"""GT 1:1 — Standalone native Windows driving & flight simulator (Python + wgpu + glfw + imgui-bundle)."""

from __future__ import annotations

import argparse
import math
import sys
import time
import numpy as np

from engine.gpu_pipeline import GPUMeshHandle, GPUPipeline
from engine.math3d import FloatingOrigin, look_at_matrix, model_trs, perspective_matrix
from engine.mesh import PackedMesh
from engine.paths import init_env
from engine.physics_bvh import CollisionWorld
from engine.preferences import SPAWN_PRESETS, WEATHER_PRESETS, Preferences, load_preferences, save_preferences
from net.multiplayer_mqtt import PREMADE_SERVERS, MultiplayerClient
from net.payments_stripe import ProCheckoutManager, verify_dev_code
from vehicles.audio import NativeAudioEngine
from vehicles.models import VehicleRig, build_vehicle_transforms, load_car_rig, load_plane_rig
from vehicles.physics_runtime import VehiclePhysicsRuntime
from world.data_streamer import DataStreamer
from world.japan import JAPAN_REGION_PRESETS
from world.mesher_cities import build_world_chunk
from world.traffic import TrafficManager
from world.vegetation_signs import build_grass_candidates, build_vegetation_and_signs


def _compute_sun_direction(time_of_day: float) -> np.ndarray:
    """Compute physical sun unit vector from 00:00..24:00 hour."""
    angle = ((time_of_day - 6.0) / 24.0) * 2.0 * math.pi
    elev = math.sin(angle)
    az = math.cos(angle)
    vec = np.array([az * 0.72, elev, -0.58], dtype=np.float32)
    n = float(np.linalg.norm(vec))
    return vec / max(n, 1e-6)


class GT11Application:
    """Coordinates wgpu rendering, 120 Hz vehicle physics, world streaming, audio, and ImGui HUD."""

    def __init__(self, headless: bool = False) -> None:
        init_env()
        self.headless = headless
        self.prefs: Preferences = load_preferences()
        lat, lon = SPAWN_PRESETS[self.prefs.active_spawn % len(SPAWN_PRESETS)][1:3]
        self.origin = FloatingOrigin(origin_lat=lat, origin_lon=lon)
        self.collision_world = CollisionWorld()
        self.streamer = DataStreamer()
        self.physics = VehiclePhysicsRuntime(self.collision_world)
        self.audio = NativeAudioEngine()
        self.multiplayer = MultiplayerClient(self.prefs.gamertag)
        self.checkout = ProCheckoutManager(self._unlock_pro)

        self.window = None
        self.gpu: GPUPipeline | None = None
        self.world_handles: list[GPUMeshHandle] = []
        self.vehicle_handles: dict[int, GPUMeshHandle] = {}
        self.active_rig: VehicleRig | None = None
        self.remote_rigs: dict[str, VehicleRig] = {}
        self.traffic = TrafficManager(self.physics.catalog.get("car", []))

        self.show_hud = True
        self.show_dev_modal = False
        self.dev_code_input = ""
        self.room_code_input = self.prefs.active_server
        self.wheel_spin = 0.0
        self.fps_smoothed = 60.0
        self._pending_chunk_future = None
        self._imgui_ctx = None

    def _unlock_pro(self) -> None:
        self.prefs.pro_unlocked = True
        save_preferences(self.prefs)
        if self.gpu is not None:
            self.gpu.set_pro_mode(True)

    def _init_window_and_gpu(self) -> None:
        if self.headless:
            self.gpu = GPUPipeline(canvas=None, width=1280, height=720, pro_mode=self.prefs.pro_unlocked)
            return

        from imgui_bundle import imgui  # type: ignore
        from wgpu.gui.glfw import WgpuCanvas  # type: ignore

        self.canvas = WgpuCanvas(title="GT 1:1", size=(1280, 720))
        self.window = getattr(self.canvas, "_window", None)
        self.gpu = GPUPipeline(canvas=self.canvas, width=1280, height=720, pro_mode=self.prefs.pro_unlocked)
        self._imgui_ctx = imgui.create_context()
        self._imgui_renderer = None
        try:
            from wgpu.utils.imgui import ImGuiRenderer  # type: ignore

            self._imgui_renderer = ImGuiRenderer(self.gpu.device, self.gpu.swapchain_format)
        except Exception:
            self._imgui_renderer = None

    def _load_world_at_origin(self) -> None:
        chunk = self.streamer.load_chunk_sync(self.origin.origin_lat, self.origin.origin_lon, span_m=1800.0)
        built = build_world_chunk(chunk, self.origin)
        veg_meshes, mask = build_vegetation_and_signs(chunk, built, self.origin)
        grass_candidates = build_grass_candidates(chunk, mask)
        self.collision_world.rebuild(built.drivable_triangles, built.wall_segments, fallback_y=float(chunk.elevation_grid.mean()))
        self.traffic.populate_around(center_y=float(chunk.elevation_grid.mean()), count=8)

        if self.gpu is not None:
            self.world_handles = [self.gpu.upload_mesh(m) for m in (built.meshes + veg_meshes)]
            self.gpu.set_grass_field(mask, chunk.grid_span_m, grass_candidates)
        self._airports_js = built.airports_js

    def spawn_vehicle(self, kind: str, vehicle_id: str) -> None:
        self.prefs.vehicle_kind = kind
        self.prefs.vehicle_id = vehicle_id
        save_preferences(self.prefs)
        if kind == "plane":
            spec = next((p for p in self.physics.catalog.get("plane", []) if p["id"] == vehicle_id), self.physics.catalog["plane"][0])
            self.active_rig = load_plane_rig(spec)
        else:
            spec = next((c for c in self.physics.catalog.get("car", []) if c["id"] == vehicle_id), self.physics.catalog["car"][0])
            self.active_rig = load_car_rig(spec)
        self.vehicle_handles.clear()
        self.physics.start(
            kind,
            self.active_rig.vehicle_id,
            stand=(0.0, 0.0, 0.0),
            airports=getattr(self, "_airports_js", None),
            dimensions=self.active_rig.dimensions,
        )

    def teleport_to(self, lat: float, lon: float) -> None:
        self.origin.teleport(lat, lon)
        self._load_world_at_origin()
        self.spawn_vehicle(self.prefs.vehicle_kind, self.prefs.vehicle_id)

    def _get_handle(self, mesh: PackedMesh) -> GPUMeshHandle:
        assert self.gpu is not None
        key = id(mesh)
        if key not in self.vehicle_handles:
            self.vehicle_handles[key] = self.gpu.upload_mesh(mesh)
        return self.vehicle_handles[key]

    def _compute_camera(self, state: dict) -> tuple[np.ndarray, np.ndarray]:
        px = float(state.get("x", 0.0))
        py = float(state.get("y", 0.0))
        pz = float(state.get("z", 0.0))
        yaw = float(state.get("yaw", 0.0))
        fx, fz = math.sin(yaw), math.cos(yaw)
        mode = self.prefs.camera_mode % 3

        if mode == 1:  # Cockpit
            eye = np.array([px + fx * 0.4, py + 1.25, pz + fz * 0.4], dtype=np.float32)
            target = np.array([px + fx * 25.0, py + 1.15, pz + fz * 25.0], dtype=np.float32)
        elif mode == 2:  # Hood
            eye = np.array([px + fx * 1.45, py + 1.18, pz + fz * 1.45], dtype=np.float32)
            target = np.array([px + fx * 25.0, py + 1.0, pz + fz * 25.0], dtype=np.float32)
        else:  # Chase
            dist = 28.0 if self.prefs.vehicle_kind == "plane" else 7.8
            height = 7.5 if self.prefs.vehicle_kind == "plane" else 2.75
            eye = np.array([px - fx * dist, py + height, pz - fz * dist], dtype=np.float32)
            target = np.array([px + fx * 6.0, py + 1.1, pz + fz * 6.0], dtype=np.float32)
        return eye, target

    def _step_and_render(self, dt: float, time_sec: float, inputs: dict, commands: dict, imgui_cb=None) -> None:
        assert self.gpu is not None and self.active_rig is not None
        substeps = max(1, min(8, int(round(dt * 120.0))))
        state = self.physics.step(substeps, inputs, wet=0.0, commands=commands)

        # Floating Origin Rebase when player exceeds 500m from local (0,0,0)
        rebase = self.origin.maybe_rebase(float(state.get("x", 0.0)), float(state.get("z", 0.0)))
        if rebase is not None:
            dx, dz = rebase
            self.collision_world.shift_all(dx, dz)
            self.physics.shift_origin(dx, dz)
            if self._pending_chunk_future is None:
                self._pending_chunk_future = self.streamer.request_chunk(self.origin.origin_lat, self.origin.origin_lon, 1800.0)

        if self._pending_chunk_future is not None and self._pending_chunk_future.done():
            try:
                chunk = self._pending_chunk_future.result()
                built = build_world_chunk(chunk, self.origin)
                veg_meshes, mask = build_vegetation_and_signs(chunk, built, self.origin)
                grass_candidates = build_grass_candidates(chunk, mask)
                self.collision_world.rebuild(built.drivable_triangles, built.wall_segments, fallback_y=float(chunk.elevation_grid.mean()))
                self.world_handles = [self.gpu.upload_mesh(m) for m in (built.meshes + veg_meshes)]
                self.gpu.set_grass_field(mask, chunk.grid_span_m, grass_candidates)
            except Exception:
                pass
            self._pending_chunk_future = None

        speed = float(state.get("v", 0.0))
        self.wheel_spin += speed * dt * 2.2
        self.audio.update(
            state,
            is_plane=(self.prefs.vehicle_kind == "plane"),
            is_electric=(self.prefs.vehicle_id == "electric"),
            master=self.prefs.master_volume,
            engine=self.prefs.engine_volume,
            effects=self.prefs.effects_volume,
        )

        # Publish multiplayer state (15 Hz rate-limited)
        lat, lon = self.origin.local_to_latlon(float(state.get("x", 0.0)), float(state.get("z", 0.0)))
        self.multiplayer.publish_state(
            lat, lon, float(state.get("y", 0.0)),
            float(state.get("yaw", 0.0)), float(state.get("pitch", 0.0)), float(state.get("bank", state.get("roll", 0.0))),
            self.prefs.vehicle_kind, self.prefs.vehicle_id,
        )

        draw_list: list[GPUMeshHandle] = list(self.world_handles)
        for vmesh, xform in build_vehicle_transforms(self.active_rig, state, self.wheel_spin):
            h = self._get_handle(vmesh)
            h.transform = xform
            draw_list.append(h)

        for tmesh, txform in self.traffic.step(dt):
            th = self._get_handle(tmesh)
            th.transform = txform
            draw_list.append(th)

        for rp in self.multiplayer.prune_stale():
            rx, rz = self.origin.latlon_to_local(rp.lat, rp.lon)
            if rp.player_id not in self.remote_rigs:
                try:
                    if rp.kind == "plane":
                        spec = next((p for p in self.physics.catalog["plane"] if p["id"] == rp.vehicle_id), self.physics.catalog["plane"][0])
                        self.remote_rigs[rp.player_id] = load_plane_rig(spec)
                    else:
                        spec = next((c for c in self.physics.catalog["car"] if c["id"] == rp.vehicle_id), self.physics.catalog["car"][0])
                        self.remote_rigs[rp.player_id] = load_car_rig(spec)
                except Exception:
                    continue
            rrig = self.remote_rigs[rp.player_id]
            for rm in rrig.body_meshes:
                rh = self._get_handle(rm)
                rh.transform = model_trs((rx, rp.y, rz), yaw=rp.yaw, pitch=rp.pitch, roll=rp.roll)
                draw_list.append(rh)

        eye, target = self._compute_camera(state)
        aspect = self.gpu.width / max(self.gpu.height, 1)
        proj = perspective_matrix(58.0, aspect, near=0.5, far=30000.0)
        view = look_at_matrix(eye, target)
        view_proj = proj @ view
        inv_vp = np.linalg.inv(view_proj).astype(np.float32)
        sun_dir = _compute_sun_direction(self.prefs.time_of_day)

        px = float(state.get("x", 0.0))
        py = float(state.get("y", 0.0))
        pz = float(state.get("z", 0.0))
        yaw = float(state.get("yaw", 0.0))
        vx = math.sin(yaw) * speed
        vz = math.cos(yaw) * speed
        wash_radius = 12.0 if self.prefs.vehicle_kind == "plane" else 3.6

        self.gpu.render_frame(
            draw_list,
            eye=eye,
            view_proj=view_proj,
            inv_view_proj=inv_vp,
            sun_dir=sun_dir,
            time_sec=time_sec,
            prefs=self.prefs,
            origin_xz=(self.origin.world_offset_x, self.origin.world_offset_z),
            water_level=0.0,
            player_pos=(px, py, pz),
            player_vel=(vx, vz),
            wash_radius=wash_radius,
            imgui_callback=imgui_cb,
        )

    def _draw_imgui_hud(self, device=None, out_view=None) -> None:
        if not self.show_hud or self.gpu is None:
            return
        from imgui_bundle import imgui  # type: ignore

        io = imgui.get_io()
        io.display_size = (float(self.gpu.width), float(self.gpu.height))
        imgui.new_frame()
        imgui.set_next_window_pos((14, 14), imgui.Cond_.first_use_ever)
        imgui.set_next_window_size((360, 480), imgui.Cond_.first_use_ever)
        if imgui.begin("GT 1:1 — Live Controls"):
            imgui.text(self.gpu.backend_label)
            st = self.physics.state
            kmh = abs(float(st.get("v", 0.0))) * 3.6
            alt = float(st.get("y", 0.0))
            imgui.text(f"FPS: {self.fps_smoothed:.0f} | Speed: {kmh:.0f} km/h | Alt: {alt:.1f} m")
            lat, lon = self.origin.local_to_latlon(float(st.get("x", 0.0)), float(st.get("z", 0.0)))
            imgui.text(f"GPS: {lat:.4f}, {lon:.4f}")
            imgui.separator()

            if imgui.collapsing_header("Original Vehicles (17 Cars / 10 Planes)", imgui.TreeNodeFlags_.default_open):
                for c in self.physics.catalog.get("car", []):
                    if imgui.selectable(f"[Car] {c['name']}", self.prefs.vehicle_kind == "car" and self.prefs.vehicle_id == c["id"])[0]:
                        self.spawn_vehicle("car", c["id"])
                for p in self.physics.catalog.get("plane", []):
                    if imgui.selectable(f"[Plane] {p['name']}", self.prefs.vehicle_kind == "plane" and self.prefs.vehicle_id == p["id"])[0]:
                        self.spawn_vehicle("plane", p["id"])

            if imgui.collapsing_header("Airports & Japan Teleports"):
                for i, (label, tlat, tlon, _) in enumerate(SPAWN_PRESETS):
                    if imgui.button(label):
                        self.prefs.active_spawn = i
                        self.teleport_to(tlat, tlon)
                for _slug, jlabel, jlat, jlon in JAPAN_REGION_PRESETS:
                    if imgui.button(f"Japan: {jlabel}"):
                        self.teleport_to(jlat, jlon)

            if imgui.collapsing_header("GTA 6 Lighting, Ocean & Weather", imgui.TreeNodeFlags_.default_open):
                changed_pop, val_pop = imgui.checkbox("GTA 6 Ultra Contrast 200x Pop", self.prefs.gta6_pop_enabled)
                if changed_pop:
                    self.prefs.gta6_pop_enabled = val_pop
                    save_preferences(self.prefs)
                for pname in WEATHER_PRESETS:
                    if imgui.small_button(pname):
                        self.prefs.apply_weather_preset(pname)
                        save_preferences(self.prefs)
                _, self.prefs.time_of_day = imgui.slider_float("Time of Day", self.prefs.time_of_day, 0.0, 24.0)
                _, self.prefs.wind_speed = imgui.slider_float("Wind Speed (m/s)", self.prefs.wind_speed, 0.0, 30.0)
                _, self.prefs.water_clarity = imgui.slider_float("Water Teal Clarity", self.prefs.water_clarity, 0.0, 1.0)
                _, self.prefs.swell_morph = imgui.slider_float("Lake <-> Stormy Ocean", self.prefs.swell_morph, 0.0, 1.0)
                _, self.prefs.cloud_coverage = imgui.slider_float("Cloud Coverage", self.prefs.cloud_coverage, 0.0, 1.0)

            if imgui.collapsing_header("Multiplayer Lobbies (EMQX TLS)"):
                for srv in PREMADE_SERVERS:
                    if imgui.button(srv):
                        self.prefs.active_server = srv
                        self.multiplayer.connect(srv, self.prefs.gamertag)
                    imgui.same_line()
                imgui.new_line()
                _, self.room_code_input = imgui.input_text("Room Code", self.room_code_input)
                if imgui.button("Join Room"):
                    self.multiplayer.connect(self.room_code_input, self.prefs.gamertag)
                remotes = list(self.multiplayer.remote_players.values())
                imgui.text(f"Server: {self.multiplayer.server_id} | Players online: {len(remotes)}")
                for rp in remotes[:8]:
                    if imgui.small_button(f"Teleport -> {rp.gamertag} ({rp.vehicle_id})"):
                        self.teleport_to(rp.lat, rp.lon)

            imgui.separator()
            if self.prefs.pro_unlocked:
                imgui.text("PRO BUNDLE ACTIVE: 4K Ultra + 1000 FPS Mode")
            else:
                if imgui.button("Unlock Pro Bundle — $5.00 (4K Ultra + 1000 FPS)"):
                    self.checkout.start_checkout()
            if self.checkout.status_message:
                imgui.text_wrapped(self.checkout.status_message)

            if self.show_dev_modal:
                _, self.dev_code_input = imgui.input_text("Dev Unlock Code", self.dev_code_input, imgui.InputTextFlags_.password)
                if imgui.button("Apply Dev Unlock"):
                    if verify_dev_code(self.dev_code_input):
                        self._unlock_pro()
                        self.show_dev_modal = False
        imgui.end()
        imgui.render()
        if self._imgui_renderer is not None and out_view is not None:
            try:
                draw_data = imgui.get_draw_data()
                if hasattr(self._imgui_renderer, "render_draw_data"):
                    self._imgui_renderer.render_draw_data(draw_data, out_view)
                elif hasattr(self._imgui_renderer, "render"):
                    self._imgui_renderer.render(draw_data)
            except Exception:
                pass

    def run_smoke_test(self, vehicle_kind: str = "car") -> int:
        """Render verification frames headlessly to confirm shaders, vehicles, and physics_bvh work cleanly."""
        self._init_window_and_gpu()
        assert self.gpu is not None
        bad_shaders = {k: v for k, v in self.gpu.shader_diagnostics.items() if v != "OK"}
        if bad_shaders:
            print(f"[SmokeTest] Shader errors: {bad_shaders}")
            return 1
        self._load_world_at_origin()
        vid = "a320" if vehicle_kind == "plane" else "vesper"
        self.spawn_vehicle(vehicle_kind, vid)
        inputs = {"throttle": 0.75, "brake": 0.0, "steer": 0.05, "pitch": 0.02, "roll": 0.0, "rudder": 0.0, "handbrake": False}
        for i in range(4):
            self._step_and_render(1.0 / 60.0, i * 0.016, inputs, {})
        print(f"[SmokeTest] Passed ({vehicle_kind}={vid}, backend={self.gpu.backend_label})")
        self.shutdown()
        return 0

    def run(self) -> None:
        import glfw  # type: ignore

        self._init_window_and_gpu()
        self._load_world_at_origin()
        self.spawn_vehicle(self.prefs.vehicle_kind, self.prefs.vehicle_id)
        self.audio.start()
        self.multiplayer.connect(self.prefs.active_server, self.prefs.gamertag)

        start_t = time.perf_counter()
        last_t = start_t
        prev_keys: set[int] = set()

        def pressed_once(win_handle, key: int) -> bool:
            is_down = glfw.get_key(win_handle, key) == glfw.PRESS
            was_down = key in prev_keys
            if is_down:
                prev_keys.add(key)
            else:
                prev_keys.discard(key)
            return is_down and not was_down

        while not self.canvas.is_closed():
            glfw.poll_events()
            now = time.perf_counter()
            dt = min(0.05, max(0.001, now - last_t))
            last_t = now
            self.fps_smoothed = self.fps_smoothed * 0.92 + (1.0 / dt) * 0.08

            win = self.window
            inputs = {"throttle": 0.0, "brake": 0.0, "steer": 0.0, "pitch": 0.0, "roll": 0.0, "rudder": 0.0, "handbrake": False}
            commands: dict = {}
            if win is not None:
                if glfw.get_key(win, glfw.KEY_ESCAPE) == glfw.PRESS:
                    break
                if glfw.get_key(win, glfw.KEY_W) == glfw.PRESS:
                    inputs["throttle"] = 1.0
                if glfw.get_key(win, glfw.KEY_S) == glfw.PRESS:
                    inputs["brake"] = 1.0
                    inputs["throttle"] = -1.0 if self.prefs.vehicle_kind == "plane" else 0.0
                if glfw.get_key(win, glfw.KEY_A) == glfw.PRESS:
                    inputs["steer"] = 1.0
                    inputs["rudder"] = -1.0
                if glfw.get_key(win, glfw.KEY_D) == glfw.PRESS:
                    inputs["steer"] = -1.0
                    inputs["rudder"] = 1.0
                if glfw.get_key(win, glfw.KEY_UP) == glfw.PRESS:
                    inputs["pitch"] = 1.0
                if glfw.get_key(win, glfw.KEY_DOWN) == glfw.PRESS:
                    inputs["pitch"] = -1.0
                if glfw.get_key(win, glfw.KEY_LEFT) == glfw.PRESS:
                    inputs["roll"] = -1.0
                if glfw.get_key(win, glfw.KEY_RIGHT) == glfw.PRESS:
                    inputs["roll"] = 1.0
                if glfw.get_key(win, glfw.KEY_SPACE) == glfw.PRESS:
                    inputs["handbrake"] = True
                    inputs["brake"] = 1.0
                if pressed_once(win, glfw.KEY_R):
                    commands["reset"] = True
                if pressed_once(win, glfw.KEY_C):
                    self.prefs.camera_mode = (self.prefs.camera_mode + 1) % 3
                if pressed_once(win, glfw.KEY_TAB):
                    self.show_hud = not self.show_hud
                if pressed_once(win, glfw.KEY_H):
                    commands["park"] = True
                if pressed_once(win, glfw.KEY_G):
                    commands["gear"] = True
                if pressed_once(win, glfw.KEY_F):
                    commands["flaps"] = 1
                if pressed_once(win, glfw.KEY_V):
                    commands["flaps"] = -1
                if pressed_once(win, glfw.KEY_L):
                    commands["autoland"] = True
                if (
                    glfw.get_key(win, glfw.KEY_LEFT_CONTROL) == glfw.PRESS
                    and glfw.get_key(win, glfw.KEY_LEFT_SHIFT) == glfw.PRESS
                    and pressed_once(win, glfw.KEY_D)
                ):
                    self.show_dev_modal = True

            self._step_and_render(dt, now - start_t, inputs, commands, imgui_cb=self._draw_imgui_hud)
        self.shutdown()

    def shutdown(self) -> None:
        save_preferences(self.prefs)
        self.audio.stop()
        self.multiplayer.disconnect()
        self.checkout.shutdown()
        self.streamer.shutdown()


def main() -> int:
    parser = argparse.ArgumentParser(description="GT 1:1 — Standalone Windows Driving & Flight Simulator")
    parser.add_argument("--smoke-test", action="store_true", help="Run offscreen frame & vehicle verification")
    parser.add_argument("--vehicle", default="car", choices=["car", "plane"], help="Vehicle kind for smoke test")
    args = parser.parse_args()

    app = GT11Application(headless=args.smoke_test)
    if args.smoke_test:
        return app.run_smoke_test(args.vehicle)
    app.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
