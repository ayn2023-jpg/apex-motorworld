"""GT 1:1 native Windows entry point."""

import argparse
import json
import logging
import math
import os
import sys
from time import perf_counter

from dotenv import load_dotenv
import glfw
from imgui_bundle import imgui
import numpy as np
from rendercanvas.glfw import RenderCanvas, loop
from wgpu.utils.imgui import ImguiRenderer

from engine.gpu_pipeline import Pipeline
from engine.math3d import look_at, perspective, rotation, translation
from engine.mesh import Material, part
from engine.paths import STATE
from net.multiplayer_mqtt import Lobby, SERVERS
from net.payments_stripe import ProCheckout
from vehicles.audio import VehicleAudio
from vehicles.models import load_model
from vehicles.physics_runtime import Simulation
from world.data_streamer import DataStreamer, FloatingOrigin, LOCATIONS, Projection
from world.mesher_cities import local_airports
from world.traffic import RED, YELLOW, GREEN, Traffic, signal_phase

load_dotenv()

LOG = logging.getLogger("GT 1:1")
FIXED_STEP = 1 / 120
CAR_CAMERAS = ("Chase", "Cockpit", "Hood", "Bumper", "Far chase")
FLIGHT_CAMERAS = ("Chase", "Cockpit", "Wing", "Survey")
OCEAN_PRESETS = (
    # (name, time_of_day, wind_speed, water_clarity, swell_morph, cloud_cov)
    ("Crystal Tropical Noon", 13.25, 6.5, 0.94, 0.25, 0.24),
    ("Golden Hour Sunset", 17.65, 7.2, 0.88, 0.36, 0.38),
    ("Calm Glass Lake", 11.50, 1.8, 0.97, 0.04, 0.14),
    ("Heavy Offshore Squall", 15.10, 21.5, 0.56, 0.95, 0.88),
    ("Midnight Clear", 23.25, 5.2, 0.82, 0.30, 0.16),
)


class Game:
    def __init__(self, canvas, args):
        self.canvas = canvas
        self.pipeline = Pipeline(canvas)
        LOG.info("GPU %s", self.pipeline.adapter.info)
        self.gui = ImguiRenderer(self.pipeline.device, canvas, self.pipeline.target_format)
        self.gui.set_gui(self.draw_ui)
        self.sim = Simulation()
        self.lobby = Lobby(self.sim.catalog)
        self.checkout = ProCheckout()
        if args.dev:
            self.checkout.developer(args.dev.replace("?dev=", "").strip())
        self.audio = VehicleAudio()
        if not args.smoke_test:
            self.audio.start()
        self.remote_models = {}
        self.remote_tags = []
        self.room_code = ""
        self.room_error = ""
        self.dev_prompt = False
        self.dev_code = ""
        self.high_fps = False
        self.ultra_mode = False
        self.kind = args.vehicle
        self.model_index = 0
        self.camera = 0
        self.paint = (0.18, 0.34, 0.72)
        self.apply_paint = False

        # Ocean, Atmosphere & GTA 6 Visual State
        self.preset_idx = 0
        self.time_of_day = 13.25
        self.wind_speed = 6.5
        self.water_clarity = 0.94
        self.swell_morph = 0.25
        self.weather = 0.24
        self.water_level = 0.20
        self.sun_angle = 0.98
        self.hide_ui = False

        self.key_history = set()
        self.terrain = {}
        self.grass_chunks = {}
        self.vehicle = []
        self.traffic = Traffic()
        self.traffic_models = {}
        self.signal_models = {}
        self.dimensions = (2., 1.8, 4.6)
        self.spec = None
        self.wheel_phase = 0.
        self.smooth_pitch = 0.
        self.smooth_roll = 0.
        self.ready = False
        self.last_time = perf_counter()
        self.start_time = self.last_time
        self.accumulator = 0.
        self.smoke = args.smoke_test
        self.frames = 0
        self.steps_checked = 0
        self.drag = None
        self.orbit_yaw = 0.
        self.orbit_pitch = 0.
        self.camera_eye = None
        self.camera_target = None
        self.stream = None
        self.change_location(args.location)
        self.canvas.add_event_handler(self.pointer, "pointer_down", "pointer_up", "pointer_move")

    def apply_preset(self, idx):
        self.preset_idx = idx
        _, tod, wind, clarity, morph, clouds = OCEAN_PRESETS[idx]
        self.time_of_day = tod
        self.wind_speed = wind
        self.water_clarity = clarity
        self.swell_morph = morph
        self.weather = clouds

    def change_location(self, index):
        _, lat, lon, airport = LOCATIONS[index]
        self.load_location(index, lat, lon, airport)

    def load_location(self, index, lat, lon, airport_code):
        if self.stream:
            self.stream.close()
        for _, drawables in self.terrain.values():
            for drawable in drawables:
                self.pipeline.release(drawable)
        self.terrain.clear()
        for gc in self.grass_chunks.values():
            gc.close()
        self.grass_chunks.clear()
        self.traffic = Traffic()
        self.location = index
        self.latitude, self.longitude = lat, lon
        self.projection = Projection(lat, lon)
        self.airports = local_airports(self.projection)
        self.airport_code = airport_code
        self.stream = DataStreamer(self.projection, self.airports)
        self.origin = FloatingOrigin()
        self.ready = False
        self.camera_eye = self.camera_target = None
        self.accumulator = 0.
        self.smooth_pitch = 0.
        self.smooth_roll = 0.
        self.spawn = (0., 0., 0.)
        self.airport = next((a for a in self.airports if a["code"] == self.airport_code), None)
        self.set_spawn()

    def set_spawn(self):
        if self.kind == "plane":
            self.airport = self.airport or min(self.airports, key=lambda a: math.hypot(*a["terminal"]), default=None)
            if self.airport:
                runway = next((r for r in self.airport["runways"] if r["name"].startswith(
                    "13R" if self.airport["code"] == "KJFK" else "04")),
                    next((r for r in self.airport["runways"] if r["name"] != self.airport["active"]),
                         self.airport["runways"][0]))
                ax, az = runway["a"]
                bx, bz = runway["b"]
                angle = math.atan2(bx - ax, bz - az)
                self.spawn = (ax + 67 * math.sin(angle), az + 67 * math.cos(angle), angle)
            else:
                self.kind = "car"
                self.model_index = 0
        self.spawn_tile = self.projection.tile(self.spawn[0], self.spawn[1])

    def choose_vehicle(self, kind, index):
        if self.kind != kind:
            self.spawn = (0., 0., 0.)
        self.kind = kind
        self.model_index = index
        self.camera = 0
        self.set_spawn()
        self.ready = False
        self.camera_eye = self.camera_target = None

    def land_spawn(self):
        candidates, _ = self.stream.patch(0, 0, 275)
        best_distance = math.inf
        for triangle in candidates:
            if triangle[-1] != 2:
                continue
            a, b, c = np.array(triangle[:9]).reshape(3, 3)
            center = .5 * (a + c)
            distance = math.hypot(center[0], center[2])
            span = b - a
            if distance < best_distance and math.hypot(span[0], span[2]) > 1:
                best_distance = distance
                self.spawn = (float(center[0]), float(center[2]), math.atan2(span[0], span[2]))

    def surfaces(self, x, z, radius=22):
        triangles, walls = self.stream.patch(x, z, radius)
        fallback = 0.
        for chunk in self.stream.loaded.values():
            hit = chunk.surface.raycast(x, z)
            if hit is not None:
                fallback = hit[0]
                break
        return {"triangles": triangles, "walls": walls, "stand": self.spawn, "airports": self.airports,
                "fallback": fallback}

    def initialize_player(self):
        if self.kind == "car":
            self.land_spawn()
        spec = self.sim.catalog[self.kind][self.model_index]
        parts, self.dimensions = load_model(self.kind, spec.get("modelId", spec.get("model", spec["id"])),
                                           spec.get("length", 0.))
        if self.spec != spec:
            for drawable in self.vehicle:
                self.pipeline.release(drawable)
            self.vehicle = [self.pipeline.upload(part) for part in parts if len(part.indexes)]
        self.spec = spec
        self.sim.reset(self.kind, spec["id"], self.surfaces(*self.spawn[:2]), self.airport, self.dimensions)
        self.wheel_phase = 0.
        self.smooth_pitch = 0.
        self.smooth_roll = 0.
        self.orbit_yaw = self.orbit_pitch = 0.
        self.ready = True

    def pointer(self, event):
        kind = event["event_type"]
        if kind == "pointer_down" and event.get("button") == 2 and not imgui.get_io().want_capture_mouse:
            self.drag = (event["x"], event["y"])
        elif kind == "pointer_up" and event.get("button") == 2:
            self.drag = None
        elif kind == "pointer_move" and self.drag:
            x, y = event["x"], event["y"]
            self.orbit_yaw += (x - self.drag[0]) * .007
            self.orbit_pitch = float(np.clip(self.orbit_pitch + (y - self.drag[1]) * .007, -1.2, 1.2))
            self.drag = (x, y)

    def controls(self):
        wanted = (glfw.KEY_W, glfw.KEY_A, glfw.KEY_S, glfw.KEY_D, glfw.KEY_UP, glfw.KEY_DOWN,
                  glfw.KEY_LEFT, glfw.KEY_RIGHT, glfw.KEY_SPACE, glfw.KEY_R, glfw.KEY_C, glfw.KEY_G,
                  glfw.KEY_F, glfw.KEY_V, glfw.KEY_L, glfw.KEY_H, glfw.KEY_TAB, glfw.KEY_ESCAPE)
        pressed = {key for key in wanted if glfw.get_key(self.canvas._window, key) == glfw.PRESS}
        tapped = pressed - self.key_history
        self.key_history = pressed
        if glfw.KEY_ESCAPE in tapped:
            self.canvas.close()
            return {}, {}
        if (glfw.KEY_D in tapped and glfw.get_key(self.canvas._window, glfw.KEY_LEFT_CONTROL) == glfw.PRESS
                and glfw.get_key(self.canvas._window, glfw.KEY_LEFT_SHIFT) == glfw.PRESS):
            self.dev_prompt = not self.dev_prompt
        if glfw.KEY_TAB in tapped:
            self.hide_ui = not self.hide_ui
        if imgui.get_io().want_text_input:
            return {}, {}

        def down(*keys):
            return int(not pressed.isdisjoint(keys))

        if glfw.KEY_C in tapped:
            self.camera = (self.camera + 1) % len(self.camera_modes)
            self.camera_eye = self.camera_target = None
        command = {"reset": glfw.KEY_R in tapped}
        if self.kind == "plane":
            command.update(gear=glfw.KEY_G in tapped, flaps=int(glfw.KEY_F in tapped) - int(glfw.KEY_V in tapped),
                           autoland=glfw.KEY_L in tapped)
            return {"throttle": down(glfw.KEY_W) - down(glfw.KEY_S), "pitch": down(glfw.KEY_UP) - down(glfw.KEY_DOWN),
                    "roll": down(glfw.KEY_RIGHT) - down(glfw.KEY_LEFT),
                    "rudder": down(glfw.KEY_D) - down(glfw.KEY_A), "brake": down(glfw.KEY_SPACE)}, command
        command["park"] = glfw.KEY_H in tapped
        return {"throttle": down(glfw.KEY_W, glfw.KEY_UP), "brake": down(glfw.KEY_S, glfw.KEY_DOWN),
                "steer": down(glfw.KEY_A, glfw.KEY_LEFT) - down(glfw.KEY_D, glfw.KEY_RIGHT),
                "hand": bool(down(glfw.KEY_SPACE))}, command

    @property
    def camera_modes(self):
        return FLIGHT_CAMERAS if self.kind == "plane" else CAR_CAMERAS

    def position(self):
        if not self.ready:
            return np.array((self.spawn[0], 0., self.spawn[1]))
        s = self.sim.state
        height = s["y"] if self.kind == "plane" else s["road"]["y"]
        return np.array((s["x"], height, s["z"]))

    def view(self, position, dt):
        if not self.ready:
            return position + (65., 320., -470.), position, None
        s = self.sim.state
        plane = self.kind == "plane"
        yaw = s["yaw"]
        if plane:
            pitch = -s.get("pitch", 0.)
            roll = s.get("bank", s.get("roll", 0.))
        else:
            # Smooth 0.12s surface normal slerp so cars climb & descend bridges smoothly
            road = s.get("road") or {}
            sx, sz = float(road.get("slopeX", 0.0)), float(road.get("slopeZ", 0.0))
            target_pitch = -math.atan(sx * math.sin(yaw) + sz * math.cos(yaw))
            target_roll = math.atan(sx * math.cos(yaw) - sz * math.sin(yaw))
            slerp_a = 1. - math.exp(-max(dt, 1e-4) / 0.12)
            self.smooth_pitch += (target_pitch - self.smooth_pitch) * slerp_a
            self.smooth_roll += (target_roll - self.smooth_roll) * slerp_a
            pitch = self.smooth_pitch - s.get("pitch", 0.)
            roll = self.smooth_roll + s.get("roll", 0.)
        pose = rotation(yaw, pitch, roll)
        width, height, length = self.dimensions
        if plane:
            distance = max(13., length * .77)
            offsets = [(0., height * .51, -distance), (0., height * .45, length * .40),
                       (width * .34, height * .31, -length * .10), (0., 14500., 1900.)]
            focus = [(0., height * .18, length * .33), (0., height * .45, length * 3.3),
                     (0., height * .18, length * .60), (0., -position[1], 0.)]
        else:
            offsets = [(0., height + 1.0, -length * 1.33), (.31, height * .74, length * .08),
                       (0., height * .72, length * .31), (0., height * .30, length * .49),
                       (0., height + 2.5, -length * 2.17)]
            focus = [(0., height * .44, 4.), (.31, height * .74, 35.), (0., height * .69, 25.),
                     (0., height * .32, 25.), (0., height * .42, 5.)]
        target = position + pose[:3, :3] @ focus[self.camera]
        eye = position + pose[:3, :3] @ offsets[self.camera]
        if plane and self.camera == 3:
            eye = position + offsets[3]
            target = np.array((position[0], 0., position[2]))
        elif self.orbit_yaw or self.orbit_pitch:
            cockpit = self.camera == 1 or (not plane and self.camera in (2, 3))
            if cockpit:
                target = eye + rotation(self.orbit_yaw, self.orbit_pitch)[:3, :3] @ (target - eye)
            else:
                eye = target + rotation(self.orbit_yaw, self.orbit_pitch)[:3, :3] @ (eye - target)
        if self.camera_eye is None or self.camera == 1:
            self.camera_eye, self.camera_target = eye, target
        else:
            alpha = 1. - math.exp(-dt * 15.)
            self.camera_eye += (eye - self.camera_eye) * alpha
            self.camera_target += (target - self.camera_target) * alpha
        return self.camera_eye, self.camera_target, pose

    def draw_ui(self):
        if self.hide_ui:
            return
        overlay = imgui.get_background_draw_list()
        for x, y, tag in self.remote_tags:
            overlay.add_text(imgui.ImVec2(x, y), 0xFFF3F5F5, tag)
        imgui.set_next_window_pos(imgui.ImVec2(14, 14), imgui.Cond_.first_use_ever)
        imgui.set_next_window_size(imgui.ImVec2(392, 0), imgui.Cond_.first_use_ever)
        expanded, _ = imgui.begin("GT 1:1 | World", flags=imgui.WindowFlags_.always_auto_resize)
        if expanded:
            info = self.pipeline.adapter.info
            imgui.text(f"{info['backend_type']} — {info['device']}")
            state = self.sim.state if self.ready else {}
            if state:
                speed = abs(state.get("indicated", state["v"])) * (1.943844 if self.kind == "plane" else 2.236936)
                lat, lon = self.projection.gps(state["x"], state["z"])
                units = "kt" if self.kind == "plane" else "mph"
                imgui.text(f"{speed:3.0f} {units}    {lat:.5f}, {lon:.5f}")
                if self.kind == "plane":
                    gear = "down" if state["gearDown"] else "up"
                    imgui.text(f"{state['y'] * 3.28084:,.0f} ft MSL   Gear {gear}   Flaps {state['flapNotch']}")
                else:
                    imgui.text(f"Gear {state['gear']}    {state['rpm']:,.0f} rpm")
            elif self.spawn_tile in self.stream.errors:
                imgui.text_wrapped("Terrain unavailable. Select a bundled location or retry.")
                if imgui.button("Retry"):
                    self.stream.errors.clear()
            else:
                imgui.text("Loading terrain and vehicle")
            imgui.separator()
            labels = [place[0] for place in LOCATIONS] + ["Custom coordinates"]
            changed, location = imgui.combo("Location", self.location, labels)
            if changed and location < len(LOCATIONS):
                self.change_location(location)
            elif changed:
                self.location = location
            if self.location == len(LOCATIONS):
                _, self.latitude = imgui.input_double("Latitude", self.latitude, format="%.6f")
                _, self.longitude = imgui.input_double("Longitude", self.longitude, format="%.6f")
                if imgui.button("Go") and -85 < self.latitude < 85 and -180 <= self.longitude <= 180:
                    self.load_location(self.location, self.latitude, self.longitude, None)
            changed, kind = imgui.combo("Mode", int(self.kind == "plane"), ("Drive", "Fly"))
            if changed:
                self.choose_vehicle(("car", "plane")[kind], 0)
            changed, model = imgui.combo("Vehicle", self.model_index, [v["name"] for v in self.sim.catalog[self.kind]])
            if changed:
                self.choose_vehicle(self.kind, model)
            changed, camera = imgui.combo("Camera", self.camera, self.camera_modes)
            if changed:
                self.camera = camera
                self.camera_eye = self.camera_target = None
            if self.kind == "car":
                _, self.apply_paint = imgui.checkbox("Custom paint", self.apply_paint)
                if self.apply_paint:
                    _, self.paint = imgui.color_edit3("Paint", self.paint)

            if imgui.collapsing_header("Ocean & Weather"):
                p_changed, p_idx = imgui.combo("Preset", self.preset_idx, [p[0] for p in OCEAN_PRESETS])
                if p_changed:
                    self.apply_preset(p_idx)
                hrs = int(self.time_of_day) % 24
                mins = int((self.time_of_day - int(self.time_of_day)) * 60)
                _, self.time_of_day = imgui.slider_float(f"Time of Day ({hrs:02d}:{mins:02d})", self.time_of_day, 0.0, 24.0)
                _, self.wind_speed = imgui.slider_float("Wind / Wave Height (m/s)", self.wind_speed, 0.0, 30.0)
                _, self.water_clarity = imgui.slider_float("Water Teal Clarity", self.water_clarity, 0.0, 1.0)
                _, self.swell_morph = imgui.slider_float("Calm Lake <-> Storm Swell", self.swell_morph, 0.0, 1.0)
                _, self.weather = imgui.slider_float("Cloud Coverage", self.weather, 0.0, 1.0)
                _, self.water_level = imgui.slider_float("Water Level (m)", self.water_level, -2.0, 5.0)
                _, self.pipeline.pop_enabled = imgui.checkbox("GTA 6 Ultra Contrast 200x Pop", self.pipeline.pop_enabled)

            if self.kind == "car":
                imgui.text_wrapped("W/S throttle and brake  |  A/D steer  |  Space handbrake")
            else:
                imgui.text_wrapped("W/S throttle  |  Arrows pitch/bank  |  A/D rudder  |  G gear  |  F/V flaps")
            imgui.text("R reset  |  C camera  |  Tab HUD")
            _, self.audio.volume = imgui.slider_float("Vehicle audio", self.audio.volume, 0., 1.)
            self.multiplayer_ui()
            self.checkout_ui()
        imgui.end()

    def multiplayer_ui(self):
        if not imgui.collapsing_header("Multiplayer lobbies"):
            return
        if self.lobby.room:
            connected = self.lobby.client.is_connected()
            players = self.lobby.players()
            imgui.text(f"{self.lobby.room} / {len(players) + int(connected)} online" if connected else "Connecting")
            if imgui.button("Leave lobby"):
                self.lobby.leave()
            for identity, peer in list(players.items())[:12]:
                if imgui.small_button(f"Travel to GT-{identity[:5]}"):
                    self.load_location(len(LOCATIONS), peer.lat, peer.lon, None)
        else:
            imgui.text_wrapped("Joining shares your in-game position and vehicle ID on a public broker.")
            for room in SERVERS:
                if imgui.button(room):
                    self.join_lobby(room)
            _, self.room_code = imgui.input_text("Room code", self.room_code)
            if imgui.button("Join code room"):
                self.join_lobby(f"ROOM-{self.room_code.strip().upper()}")
            if self.room_error:
                imgui.text_wrapped(self.room_error)

    def join_lobby(self, room):
        try:
            self.lobby.join(room)
            self.room_error = ""
        except (ValueError, OSError) as error:
            self.room_error = str(error)

    def checkout_ui(self):
        self.checkout.poll()
        if self.dev_prompt:
            _, self.dev_code = imgui.input_text("Developer code", self.dev_code, imgui.InputTextFlags_.password)
            if imgui.button("Verify code"):
                self.checkout.developer(self.dev_code)
                self.dev_code = ""
                self.dev_prompt = False
        if not imgui.collapsing_header("Display"):
            return
        if self.checkout.pro:
            u_changed, self.ultra_mode = imgui.checkbox("4K Ultra Preset (4096 CSM / 512 FFT / 200m Grass)", self.ultra_mode)
            if u_changed or imgui.button("Apply 3840x2160"):
                if self.ultra_mode:
                    self.canvas.set_logical_size(3840, 2160)
                self.pipeline.set_ultra(self.ultra_mode, self.high_fps)
            changed, self.high_fps = imgui.checkbox("1000 FPS Uncapped Mode", self.high_fps)
            if changed:
                self.canvas.set_update_mode("continuous", max_fps=1000 if self.high_fps else 60)
                self.pipeline.set_ultra(self.ultra_mode, self.high_fps)
        elif self.checkout.configured and self.checkout.pending is None:
            if imgui.button("Unlock 4K Ultra + 1000 FPS / $5"):
                self.checkout.start()
        if self.checkout.status:
            imgui.text_wrapped(self.checkout.status)

    def multiplayer_objects(self, objects, position, offset, vp, dt):
        self.remote_tags = []
        players = self.lobby.players()
        valid = set()
        for identity, peer in players.items():
            x, z = self.projection.local(peer.lat, peer.lon)
            target = np.array((x, peer.y, z))
            if np.linalg.norm(target - position) > 1100. or len(valid) >= 8:
                continue
            spec = next(i for i in self.sim.catalog[peer.kind] if i["id"] == peer.model)
            saved = self.remote_models.get(identity)
            if saved is not None and saved[0] != peer.model:
                for drawable in saved[3]:
                    self.pipeline.release(drawable)
                saved = None
            if saved is None:
                parts, dims = load_model(peer.kind, spec.get("modelId", spec.get("model", spec["id"])),
                                         spec.get("length", 0.))
                saved = (peer.model, target.copy(), peer.yaw,
                         [self.pipeline.upload(p) for p in parts if len(p.indexes)], dims[1])
            model, point, yaw, drawables, height = saved
            delta = target - point
            alpha = 1. - math.exp(-dt * 14.)
            if np.linalg.norm(delta) > 80.:
                point = target
            else:
                point += delta * alpha
            yaw += math.atan2(math.sin(peer.yaw - yaw), math.cos(peer.yaw - yaw)) * alpha
            self.remote_models[identity] = (model, point, yaw, drawables, height)
            transform = translation(point - offset) @ rotation(yaw)
            objects.extend((d, transform @ d.part.transform, None) for d in drawables)
            label = vp @ np.array((*(point - offset + (0., height + .45, 0.)), 1.))
            if label[3] > .05 and all(abs(label[i]) < label[3] for i in (0, 1)):
                width, status_height = self.canvas.get_logical_size()
                self.remote_tags.append(((label[0] / label[3] + 1.) * width * .5 - 23.,
                                         (1. - label[1] / label[3]) * status_height * .5, f"GT-{identity[:5]}"))
            valid.add(identity)
        for identity in tuple(self.remote_models):
            if identity not in valid:
                for drawable in self.remote_models.pop(identity)[3]:
                    self.pipeline.release(drawable)

    def traffic_objects(self, objects, position, offset, dt, moment):
        lanes = [lane for chunk in self.stream.loaded.values() for lane in chunk.lanes]
        self.traffic.update(dt, moment, position, lanes)
        active = {id(car) for car in self.traffic.cars}
        for key in tuple(self.traffic_models):
            if key not in active:
                for drawable in self.traffic_models.pop(key):
                    self.pipeline.release(drawable)
        for car in self.traffic.cars:
            key = id(car)
            if key not in self.traffic_models:
                parts, _ = load_model("car", "sport-car")
                self.traffic_models[key] = [self.pipeline.upload(p) for p in parts if len(p.indexes)]
            point, yaw, pitch = car.lane.at(car.along)
            model = translation(point - offset) @ rotation(yaw, pitch)
            objects.extend((d, model @ d.part.transform, car.color) for d in self.traffic_models[key])
        visible = set()
        for tile, chunk in self.stream.loaded.items():
            for i, (point, direction, signal) in enumerate(chunk.signals):
                if np.linalg.norm(point - position) > 220.:
                    continue
                key = (tile, i)
                visible.add(key)
                if key not in self.signal_models:
                    ring = [(.079 * math.cos(t), .079 * math.sin(t), 0.) for t in np.arange(12) * math.tau / 12]
                    indices = [index for j in range(12) for index in (12, j, (j + 1) % 12)]
                    self.signal_models[key] = self.pipeline.upload(part(
                        ring + [(0, 0, 0)], indices, Material(paint=True),
                    ))
                color, delta = {"red": (RED, .19), "yellow": (YELLOW, 0.), "green": (GREEN, -.19)}[signal_phase(signal, moment)]
                position_on_head = point + (direction[0] * .06, delta, direction[1] * .06)
                transform = translation(position_on_head - offset) @ rotation(math.atan2(direction[0], direction[1]))
                objects.append((self.signal_models[key], transform, (*color, 1.)))
        for key in tuple(self.signal_models):
            if key not in visible:
                self.pipeline.release(self.signal_models.pop(key))

    def draw(self):
        now = perf_counter()
        dt = min(now - self.last_time, .10)
        self.last_time = now
        width, height = self.canvas.get_physical_size()
        if width < 1 or height < 1:
            return
        inputs, commands = self.controls()
        if self.canvas.get_closed():
            return
        position = self.position()
        for key in self.stream.update(position[0], position[2]):
            if key in self.terrain:
                _, drawables = self.terrain.pop(key)
                for drawable in drawables:
                    self.pipeline.release(drawable)
            if key in self.grass_chunks:
                self.grass_chunks.pop(key).close()
        for key, chunk in self.stream.poll():
            self.terrain[key] = (chunk.origin, [self.pipeline.upload(p) for p in chunk.parts])
            gc = self.pipeline.upload_grass(chunk.origin, chunk.size, chunk.grass_blades, chunk.exclusion_mask)
            if gc is not None:
                self.grass_chunks[key] = gc
        if not self.ready and self.spawn_tile in self.terrain:
            self.initialize_player()
        if self.ready:
            if self.smoke:
                inputs = {"throttle": 1, "brake": 0, "steer": 0, "hand": False,
                          "roll": 0, "pitch": 0, "rudder": 0}
            self.accumulator += dt
            count = min(12, int(self.accumulator / FIXED_STEP))
            if count or any(commands.values()):
                if imgui.get_io().want_text_input:
                    inputs = {"throttle": 0, "brake": 0, "steer": 0, "hand": False,
                              "roll": 0, "pitch": 0, "rudder": 0}
                before = self.position()
                model_state = self.sim.state
                if commands.get("reset"):
                    x, z = self.spawn[:2]
                    self.camera_eye = self.camera_target = None
                else:
                    x, z = before[0], before[2]
                self.sim.step(self.surfaces(x, z, max(22., abs(model_state["v"]) * .13 + 12)),
                              inputs, count, 0., commands)
                self.steps_checked += count
                if self.kind == "car":
                    self.wheel_phase += self.sim.state["v"] * count * FIXED_STEP / self.spec["radius"]
                self.accumulator -= count * FIXED_STEP
            position = self.position()
            state = self.sim.state
            self.audio.update(state, self.spec, self.kind == "plane", self.camera == 1)
            if self.lobby.room:
                lat, lon = self.projection.gps(position[0], position[2])
                self.lobby.send(self.kind, self.spec["id"], lat, lon, position[1], state["yaw"], state["v"])
        offset = self.origin.update(position)
        eye, target, pose = self.view(position, dt)
        view = look_at(eye - offset, target - offset)
        vp = perspective(63., width / height) @ view
        objects = []
        for origin, drawables in self.terrain.values():
            transform = translation(origin - offset)
            objects.extend((d, transform, None) for d in drawables)
        if self.ready and self.kind == "car" and not self.smoke:
            self.traffic_objects(objects, position, offset, dt, now - self.start_time)
        if self.ready and (self.camera != 1 and (self.kind == "plane" or self.camera != 3)):
            root = translation(position - offset) @ pose
            paint = (*self.paint, 1.) if self.apply_paint else None
            for d in self.vehicle:
                p = d.part
                transform = p.transform
                if p.pivot is not None and self.kind == "car":
                    steer = self.sim.state["steer"] if p.pivot[2] > 0 else 0.
                    transform = (translation(p.pivot) @ rotation(steer, self.wheel_phase)
                                 @ translation(-p.pivot) @ transform)
                objects.append((d, root @ transform, paint))
        if self.lobby.room or self.remote_models:
            self.multiplayer_objects(objects, position, offset, vp, dt)

        # Wake & rotor-wash emitters when near or skimming water surface
        wake_emitters = []
        if self.ready:
            rel_x = float(position[0] - offset[0])
            rel_z = float(position[2] - offset[2])
            alt_above_water = float(position[1]) - self.water_level
            speed = abs(float(self.sim.state.get("v", 0.0)))
            yaw = float(self.sim.state.get("yaw", 0.0))
            vx, vz = math.sin(yaw) * speed, math.cos(yaw) * speed
            if self.kind == "plane" and -3.0 < alt_above_water < 34.0:
                wash_strength = (1.0 - max(0.0, alt_above_water) / 34.0) * 0.48
                wake_emitters.append((rel_x, rel_z, vx, vz, max(4.5, self.dimensions[0] * 0.6), wash_strength, 0.75))
            elif self.kind == "car" and -4.0 < alt_above_water < 2.2 and speed > 0.3:
                wake_emitters.append((rel_x, rel_z, vx, vz, 2.2, min(0.55, speed * 0.025), 0.9))

        # Sun direction & physical lux from Time of Day
        day_rad = (self.time_of_day - 6.0) / 12.0 * math.pi
        sun_y = math.sin(day_rad)
        sun_x = math.cos(day_rad) * 0.85
        sun_z = 0.52
        norm = max(1e-5, math.sqrt(sun_x * sun_x + sun_y * sun_y + sun_z * sun_z))
        lux = 6.5 * max(0.06, sun_y) + 0.35
        sun = (sun_x / norm, sun_y / norm, sun_z / norm, lux)

        self.pipeline.draw(
            vp, eye - offset, sun,
            (now - self.start_time, self.weather, offset[0], offset[2]),
            objects,
            player_pos=position - offset,
            water_level=self.water_level,
            water_clarity=self.water_clarity,
            swell_morph=self.swell_morph,
            wind_speed=self.wind_speed,
            wake_emitters=wake_emitters,
            grass_chunks=tuple(self.grass_chunks.values()),
            dt=dt,
        )
        self.gui.render()
        self.frames += 1
        if self.smoke and self.ready and self.steps_checked >= 60:
            if not np.all(np.isfinite(position)) or self.sim.state["v"] <= 0.:
                raise RuntimeError(f"Failed to move the original {self.kind} in the native window")
            result = {"frames": self.frames, "physics_steps": self.steps_checked,
                      "speed_mps": self.sim.state["v"], "vehicle": self.spec["id"],
                      "location": LOCATIONS[self.location][0], "gpu": dict(self.pipeline.adapter.info)}
            (STATE / f"smoke-{self.kind}.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
            self.canvas.close()
        elif self.smoke and now - self.start_time > 55:
            raise RuntimeError(f"Smoke test timed out waiting for terrain: {self.stream.errors}")

    def close(self):
        self.checkout.close()
        self.lobby.leave()
        self.audio.close()
        self.sim.close()
        self.stream.close()


def main():
    parser = argparse.ArgumentParser(description="GT 1:1 native desktop")
    parser.add_argument("--smoke-test", action="store_true")
    parser.add_argument("--vehicle", choices=("car", "plane"), default="car")
    parser.add_argument("--location", type=int, choices=range(len(LOCATIONS)), default=0)
    parser.add_argument("--dev", default="")
    args = parser.parse_args()
    STATE.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(filename=STATE / "gt.log", level=logging.INFO, encoding="utf-8",
                        format="%(asctime)s %(levelname)s %(message)s")
    os.environ.setdefault("WGPU_LOG_LEVEL", "warn")
    canvas = RenderCanvas(title="GT 1:1", size=(1280, 720), update_mode="continuous", max_fps=60, vsync=False)
    game = Game(canvas, args)
    error = None

    def draw():
        nonlocal error
        try:
            game.draw()
        except Exception as exc:
            LOG.exception("Native frame failed")
            error = exc
            canvas.close()

    try:
        canvas.request_draw(draw)
        loop.run()
    finally:
        game.close()
    if error is not None:
        raise error


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        LOG.exception("GT 1:1 stopped")
        if not getattr(sys, "stderr", None) and "--smoke-test" not in sys.argv:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, f"{exc}\n\nLog file: {STATE / 'gt.log'}", "GT 1:1", 0x10)
        raise SystemExit(1) from exc
