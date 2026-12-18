"""GT 101 native Windows entry point."""

import argparse
import json
import logging
import math
import os
import sys
from time import perf_counter

import glfw
from imgui_bundle import imgui
import numpy as np
from rendercanvas.glfw import RenderCanvas, loop
from wgpu.utils.imgui import ImguiRenderer

from engine.frontend import Frontend
from engine.window_chrome import WindowChrome, set_identity
from engine.background import asset_workers
from engine.recovery import SessionRecovery
from engine.updates import Updates
from engine.version import PRODUCT, VERSION
from engine.gpu_pipeline import Pipeline
from engine.preferences import Preferences, PRESETS
from engine.math3d import frustum_planes, look_at, perspective, rotation, sphere_visible, translation
from engine.mesh import Material, part
from engine.paths import STATE
from net.multiplayer_mqtt import Lobby, SERVERS
from net.payments_stripe import ProCheckout
from vehicles.audio import VehicleAudio
from vehicles.models import load_model
from vehicles.physics_runtime import Simulation
from world.data_streamer import DataStreamer, FloatingOrigin, LOCATIONS, Projection
from world.japan import JapanStreamer, REGIONS
from world.mesher_cities import local_airports
from world.traffic import RED, YELLOW, GREEN, Traffic, signal_phase

LOG = logging.getLogger(PRODUCT)
FIXED_STEP = 1 / 120
CAR_CAMERAS = ("Chase", "Cockpit", "Hood", "Bumper", "Far chase")
FLIGHT_CAMERAS = ("Chase", "Cockpit", "Wing", "Survey")


class Game:
    def __init__(self, canvas, args):
        self.canvas = canvas
        self.chrome = WindowChrome(canvas) if hasattr(canvas,"_window") and not args.smoke_test else None
        self.pipeline = Pipeline(canvas)
        LOG.info("GPU %s", self.pipeline.adapter.info)
        self.gui = ImguiRenderer(self.pipeline.device, canvas, self.pipeline.target_format)
        self.sim = Simulation()
        self.lobby = Lobby(self.sim.catalog)
        self.checkout = ProCheckout()
        self.preferences = Preferences.load()
        self.recovery_message = ""
        if getattr(args,"safe_mode",False) or getattr(args,"recovered",False):
            self.preferences.preset = "Performance"
            self.preferences.frame_limit = 60
            self.recovery_message = "Safe graphics are active after an interrupted session."
        self.updates = Updates(enabled=not args.smoke_test, automatic=self.preferences.check_updates)
        self.frame_rate = 60.
        self.fullscreen = False
        self.menu_open = not args.smoke_test and (not args.drive_now or bool(self.recovery_message))
        self.session_started = not self.menu_open
        self.japan_index = None
        self.world_index = args.location
        self.apply_preferences()
        self.audio = VehicleAudio()
        self.audio.volume = self.preferences.volume
        if not args.smoke_test:
            self.audio.start()
        self.remote_models = {}
        self.remote_jobs = {}
        self.remote_uploads = {}
        self.remote_failures = {}
        self.remote_tags = []
        self.room_code = ""
        self.room_error = ""
        self.room_selection = 0
        self.room_started = 0.
        self.kind = args.vehicle
        self.model_index = 0
        self.camera = 0
        self.paint = (0.18, 0.34, 0.72)
        self.apply_paint = False
        self.weather = 0.
        self.sun_angle = .94
        self.hide_ui = False
        self.key_history = set()
        self.terrain = {}
        self.terrain_uploads = {}
        self.region_job = None
        self.vehicle_job = None
        self.vehicle_build = None
        self.load_error = ""
        self.load_started = perf_counter()
        self.waiting_terrain = False
        self.vehicle = []
        self.showroom_floor = None
        self.traffic = Traffic()
        self.traffic_models = {}
        self.signal_models = {}
        self.dimensions = (2., 1.8, 4.6)
        self.spec = None
        self.wheel_phase = 0.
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
        self.spawn = (0.,0.,0.)
        self.spawn_tile = None
        if args.japan is None:
            self.change_location(args.location)
        else:
            self.change_japan(next(i for i,r in enumerate(REGIONS) if r["id"]==args.japan))
        self.frontend = Frontend(self)
        self.gui.set_gui(self.frontend.draw)
        self.canvas.add_event_handler(self.pointer, "pointer_down", "pointer_up", "pointer_move")

    def change_location(self, index):
        _, lat, lon, airport = LOCATIONS[index]
        self.load_location(index, lat, lon, airport)

    @property
    def location_name(self):
        if self.japan_index is not None:
            return REGIONS[self.japan_index]["name"]+" / Japan"
        return LOCATIONS[self.location][0] if self.location < len(LOCATIONS) else "Custom coordinates"

    def apply_preferences(self):
        scale,aa,radius,traffic_limit,_ = PRESETS[self.preferences.preset]
        self.pipeline.render_scale = scale
        self.pipeline.antialias = aa
        self.view_radius = radius
        self.traffic_limit = traffic_limit
        if getattr(self,"stream",None) is not None:
            self.stream.radius = radius + int(self.japan_index is not None)
        self.canvas.set_update_mode("continuous",max_fps=self.preferences.frame_limit)

    def save_preferences(self):
        try:
            self.preferences.save()
        except OSError:
            LOG.warning("Display settings could not be saved")

    def toggle_fullscreen(self):
        window = self.canvas._window
        if self.fullscreen:
            x,y,w,h = self.windowed_bounds
            glfw.set_window_monitor(window,None,x,y,w,h,glfw.DONT_CARE)
        else:
            monitor = glfw.get_primary_monitor()
            if monitor is None:
                return
            mode = glfw.get_video_mode(monitor)
            self.windowed_bounds = (*glfw.get_window_pos(window),*glfw.get_window_size(window))
            glfw.set_window_monitor(window,monitor,0,0,*mode.size,mode.refresh_rate)
        self.fullscreen = not self.fullscreen

    def reset_scene(self):
        if self.stream:
            self.stream.close()
        self.stream = None
        if self.region_job:
            self.region_job.cancel()
            self.region_job = None
        self.clear_vehicle_request()
        self.terrain_uploads.clear()
        self.load_error = ""
        self.load_started = perf_counter()
        self.waiting_terrain = False
        for _, drawables in self.terrain.values():
            for drawable in drawables:
                self.pipeline.release(drawable)
        self.terrain.clear()
        self.traffic = Traffic()
        for models in self.traffic_models.values():
            for drawable in models:
                self.pipeline.release(drawable)
        self.traffic_models.clear()
        for drawable in self.signal_models.values():
            self.pipeline.release(drawable)
        self.signal_models.clear()
        self.session_started = False
        self.ready = False
        self.camera_eye = self.camera_target = None
        self.accumulator = 0.
        self.origin = FloatingOrigin()
        self.last_ground = None

    def load_location(self, index, lat, lon, airport_code):
        self.reset_scene()
        self.japan_index = None
        if index < len(LOCATIONS):
            self.world_index = index
        self.location = index
        self.latitude, self.longitude = lat, lon
        self.projection = Projection(lat, lon)
        self.airports = local_airports(self.projection)
        self.airport_code = airport_code
        self.stream = DataStreamer(self.projection,self.airports,radius=self.view_radius)
        self.spawn = (0., 0., 0.)
        self.airport = next((a for a in self.airports if a["code"] == self.airport_code), None)
        self.set_spawn()

    def change_japan(self,index):
        self.reset_scene()
        self.japan_index = index
        region = REGIONS[index]
        self.projection = Projection(*region["center"])
        self.airports = []
        self.airport = None
        if self.kind != "car":
            self.kind = "car"
            self.model_index = 0
            self.camera = 0
        self.spawn = (0.,0.,0.)
        self.spawn_tile = None
        self.region_job = asset_workers.submit(JapanStreamer,self.projection,region["id"])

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
        self.spawn_tile = self.stream.tile_at(self.spawn[0],self.spawn[1])

    def clear_vehicle_request(self):
        if self.vehicle_job:
            self.vehicle_job.cancel()
            self.vehicle_job = None
        if self.vehicle_build:
            for drawable in self.vehicle_build[2]:
                self.pipeline.release(drawable)
            self.vehicle_build = None

    def choose_vehicle(self, kind, index):
        if self.stream is None:
            return
        self.clear_vehicle_request()
        self.load_error = ""
        self.load_started = perf_counter()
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
        fallback = self.last_ground if self.last_ground is not None else 0.
        for chunk in self.stream.loaded.values():
            hit = chunk.surface.raycast(x,z)
            if hit is not None:
                fallback = hit[0]
                self.last_ground = fallback
                break
        return {"triangles": triangles, "walls": walls, "stand": self.spawn, "airports": self.airports,
                "fallback": fallback}

    def initialize_player(self):
        spec = self.sim.catalog[self.kind][self.model_index]
        try:
            if self.spec != spec:
                if self.vehicle_job is None and self.vehicle_build is None:
                    model = spec.get("modelId", spec.get("model",spec["id"]))
                    self.vehicle_job = asset_workers.submit(load_model,self.kind,model,spec.get("length",0.))
                    return
                if self.vehicle_job:
                    if not self.vehicle_job.done():
                        return
                    job,self.vehicle_job = self.vehicle_job,None
                    parts,dimensions = job.result()
                    self.vehicle_build = ([p for p in parts if len(p.indexes)],dimensions,[])
                parts,dimensions,drawables = self.vehicle_build
                stop = perf_counter()+.004
                while len(drawables)<len(parts):
                    drawables.append(self.pipeline.upload(parts[len(drawables)]))
                    if perf_counter()>=stop:
                        return
                for drawable in self.vehicle:
                    self.pipeline.release(drawable)
                self.vehicle,self.dimensions = drawables,dimensions
                self.vehicle_build = None
                self.spec = spec
            if self.kind == "car" and self.japan_index is None:
                self.land_spawn()
            self.sim.reset(self.kind,spec["id"],self.surfaces(*self.spawn[:2]),self.airport,self.dimensions)
        except Exception:
            LOG.exception("Player preparation failed for %s",spec["id"])
            self.clear_vehicle_request()
            self.load_error = "Vehicle preparation failed."
            return
        self.wheel_phase = 0.
        self.orbit_yaw = self.orbit_pitch = 0.
        self.ready = True

    def update_stream(self,position):
        if self.region_job and self.region_job.done():
            job,self.region_job = self.region_job,None
            try:
                self.stream = job.result()
                self.stream.radius = self.view_radius+1
                self.spawn = self.stream.spawn
                self.set_spawn()
            except Exception:
                LOG.exception("Japan region preparation failed")
                self.load_error = "This Japan region could not be opened."
        if self.stream is None:
            return
        x,z = position[0],position[2]
        for key in self.stream.update(x,z,prefetch=self.ready and not self.menu_open):
            self.terrain_uploads.pop(key,None)
            if key in self.terrain:
                _,drawables = self.terrain.pop(key)
                for drawable in drawables:
                    self.pipeline.release(drawable)
        for key,chunk in self.stream.poll(limit=2):
            self.terrain[key] = (chunk.origin,[])
            self.terrain_uploads[key] = iter(chunk.parts)
        anchor = self.stream.tile_at(x,z) if self.ready else self.spawn_tile
        keys = sorted(self.terrain_uploads,key=lambda key:key!=anchor)
        stop = perf_counter()+.004
        for key in keys:
            _,drawables = self.terrain[key]
            try:
                for part_data in self.terrain_uploads[key]:
                    drawables.append(self.pipeline.upload(part_data))
                    if perf_counter()>=stop:
                        return
            except Exception:
                LOG.exception("Terrain graphics upload failed for %s",key)
                self.stream.errors[key] = "Terrain graphics could not be prepared."
                del self.stream.loaded[key]
                del self.terrain[key]
                for drawable in drawables:
                    self.pipeline.release(drawable)
            del self.terrain_uploads[key]

    @property
    def terrain_error(self):
        return self.load_error or (self.stream is not None and self.spawn_tile in self.stream.errors)

    def retry_loading(self):
        if self.stream is None and self.japan_index is not None:
            self.change_japan(self.japan_index)
        else:
            self.load_error = ""
            self.load_started = perf_counter()
            if self.stream is not None:
                self.stream.errors.clear()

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
            self.drag = (x,y)

    def controls(self):
        if not self.smoke and not glfw.get_window_attrib(self.canvas._window,glfw.FOCUSED):
            self.menu_open = True
            self.key_history.clear()
            return {},{}
        wanted = (glfw.KEY_W, glfw.KEY_A, glfw.KEY_S, glfw.KEY_D, glfw.KEY_UP, glfw.KEY_DOWN,
                  glfw.KEY_LEFT, glfw.KEY_RIGHT, glfw.KEY_SPACE, glfw.KEY_R, glfw.KEY_C, glfw.KEY_G,
                  glfw.KEY_F, glfw.KEY_V, glfw.KEY_L, glfw.KEY_H, glfw.KEY_TAB, glfw.KEY_ESCAPE)
        pressed = {key for key in wanted if glfw.get_key(self.canvas._window, key) == glfw.PRESS}
        tapped = pressed - self.key_history
        self.key_history = pressed
        if glfw.KEY_ESCAPE in tapped:
            if self.session_started or not self.menu_open:
                self.menu_open = not self.menu_open
                self.camera_eye = self.camera_target = None
            else:
                self.frontend.tab = "World"
            return {},{}
        if glfw.KEY_TAB in tapped:
            self.hide_ui = not self.hide_ui
        if self.menu_open or imgui.get_io().want_text_input:
            return {},{}
        def down(*keys):
            return int(not pressed.isdisjoint(keys))
        if glfw.KEY_C in tapped:
            self.camera = (self.camera + 1) % len(self.camera_modes)
            self.camera_eye = self.camera_target = None
        command = {"reset": glfw.KEY_R in tapped}
        if self.kind == "plane":
            command.update(gear=glfw.KEY_G in tapped, flaps=int(glfw.KEY_F in tapped)-int(glfw.KEY_V in tapped),
                           autoland=glfw.KEY_L in tapped)
            return {"throttle": down(glfw.KEY_W)-down(glfw.KEY_S), "pitch": down(glfw.KEY_UP)-down(glfw.KEY_DOWN),
                    "roll": down(glfw.KEY_RIGHT)-down(glfw.KEY_LEFT),
                    "rudder": down(glfw.KEY_D)-down(glfw.KEY_A), "brake": down(glfw.KEY_SPACE)}, command
        command["park"] = glfw.KEY_H in tapped
        return {"throttle": down(glfw.KEY_W,glfw.KEY_UP), "brake": down(glfw.KEY_S,glfw.KEY_DOWN),
                "steer": down(glfw.KEY_A,glfw.KEY_LEFT)-down(glfw.KEY_D,glfw.KEY_RIGHT),
                "hand": bool(down(glfw.KEY_SPACE))}, command

    @property
    def camera_modes(self):
        return FLIGHT_CAMERAS if self.kind == "plane" else CAR_CAMERAS

    def position(self):
        if not self.ready:
            return np.array((self.spawn[0], 0., self.spawn[1]))
        s = self.sim.state
        height = s["y"] if self.kind == "plane" else s["road"]["y"]
        return np.array((s["x"],height,s["z"]))

    def render_state(self):
        state = self.sim.state
        position = self.position()
        if not self.ready or self.menu_open or not state.get("renderPrevious"):
            return position,state
        before = state["renderPrevious"]
        alpha = min(1.,max(0.,self.accumulator/FIXED_STEP))
        position = np.array((before["x"],before["y"],before["z"]))*(1-alpha)+position*alpha
        yaw = state["yaw"]-before["yaw"]
        roll = state.get("bank",state.get("roll",0.))
        return position,{**state,
                         "yaw":before["yaw"]+math.atan2(math.sin(yaw),math.cos(yaw))*alpha,
                         "pitch":before["pitch"]+(state["pitch"]-before["pitch"])*alpha,
                         "bank":before["roll"]+(roll-before["roll"])*alpha}

    def view(self, position, state, dt):
        if not self.ready:
            return position + (65., 320., -470.), position, None
        s = state
        plane = self.kind == "plane"
        yaw = s["yaw"]
        pose = rotation(yaw, -s.get("pitch",0.), s.get("bank",s.get("roll",0.)))
        width, height, length = self.dimensions
        if self.menu_open and not self.session_started:
            angle = yaw + 1.05 + .17*math.sin((perf_counter()-self.start_time)*.22)
            distance = max(7.4,length*.95)
            eye = position + (math.sin(angle)*distance,max(2.,height*.84),math.cos(angle)*distance)
            forward = np.array((math.cos(angle),0.,-math.sin(angle)))
            target = position + (0.,height*.43,0.) - forward * length * .64
            return eye,target,pose
        if plane:
            distance = max(13.,length * .77)
            offsets = [(0.,height*.51,-distance), (0.,height*.45,length*.40),
                       (width*.34,height*.31,-length*.10), (0.,14500.,1900.)]
            focus = [(0.,height*.18,length*.33),(0.,height*.45,length*3.3),
                     (0.,height*.18,length*.60),(0.,-position[1],0.)]
        else:
            offsets = [(0.,height+1.0,-length*1.33),(.31,height*.74,length*.08),
                       (0.,height*.72,length*.31),(0.,height*.30,length*.49),
                       (0.,height+2.5,-length*2.17)]
            focus = [(0.,height*.44,4.),(.31,height*.74,35.),(0.,height*.69,25.),
                     (0.,height*.32,25.),(0.,height*.42,5.)]
        target = position + pose[:3,:3] @ focus[self.camera]
        eye = position + pose[:3,:3] @ offsets[self.camera]
        if plane and self.camera == 3:
            eye = position + offsets[3]
            target = np.array((position[0],0.,position[2]))
        elif self.orbit_yaw or self.orbit_pitch:
            cockpit = self.camera == 1 or (not plane and self.camera in (2,3))
            if cockpit:
                target = eye + rotation(self.orbit_yaw,self.orbit_pitch)[:3,:3] @ (target-eye)
            else:
                eye = target + rotation(self.orbit_yaw,self.orbit_pitch)[:3,:3] @ (eye-target)
        if self.camera_eye is None or self.camera == 1:
            self.camera_eye, self.camera_target = eye, target
        else:
            alpha = 1. - math.exp(-dt*15.)
            self.camera_eye += (eye-self.camera_eye)*alpha
            self.camera_target += (target-self.camera_target)*alpha
        return self.camera_eye, self.camera_target, pose

    def multiplayer_ui(self):
        if not imgui.collapsing_header("Multiplayer lobbies",imgui.TreeNodeFlags_.default_open):
            return
        if self.lobby.room:
            connected = self.lobby.client.is_connected()
            players = self.lobby.players()
            elapsed = perf_counter()-self.room_started
            if connected:
                imgui.text(f"{self.lobby.room} / {len(players)+1} connected")
                imgui.text_wrapped("Drive or fly in a shared session. Nearby players appear in the world.")
            else:
                imgui.text(f"Connecting to {self.lobby.room}   {int(elapsed)}s")
                if elapsed>=12:
                    imgui.text_wrapped("Still waiting for the lobby. You can leave, pick another region, or keep playing solo.")
            if imgui.button("Leave lobby"):
                self.lobby.leave()
            for identity,peer in list(players.items())[:12]:
                if imgui.small_button(f"Travel to GT-{identity[:5]}"):
                    self.load_location(len(LOCATIONS),peer.lat,peer.lon,None)
        else:
            imgui.text_wrapped("Joining shares your in-game position and vehicle ID on a public broker.")
            _, self.room_selection = imgui.combo("Region",self.room_selection,SERVERS)
            if imgui.button("Join regional lobby"):
                self.join_lobby(SERVERS[self.room_selection])
            imgui.separator()
            imgui.text("Play with friends")
            _,self.room_code = imgui.input_text("Room code",self.room_code)
            if imgui.button("Join code room"):
                self.join_lobby(f"ROOM-{self.room_code.strip().upper()}")
            if self.room_error:
                imgui.text_wrapped(self.room_error)

    def join_lobby(self, room):
        try:
            self.lobby.join(room)
            self.room_started = perf_counter()
            self.room_error = ""
        except (ValueError,OSError) as error:
            self.room_error = str(error)

    def multiplayer_objects(self,objects,position,offset,vp,dt):
        self.remote_tags = []
        players = self.lobby.players()
        valid = set()
        budget = perf_counter()+.004
        for identity,peer in players.items():
            x,z = self.projection.local(peer.lat,peer.lon)
            target = np.array((x,peer.y,z))
            if np.linalg.norm(target-position)>1100. or len(valid)>=8:
                continue
            valid.add(identity)
            self.keep_remote_model(identity,peer.model)
            saved = self.remote_models.get(identity)
            if saved is None:
                if self.remote_failures.get(identity)==peer.model:
                    continue
                try:
                    if identity not in self.remote_jobs and identity not in self.remote_uploads:
                        spec = next(i for i in self.sim.catalog[peer.kind] if i["id"]==peer.model)
                        name = spec.get("modelId",spec.get("model",spec["id"]))
                        self.remote_jobs[identity] = (peer.model,asset_workers.submit(load_model,peer.kind,name,spec.get("length",0.)))
                    if identity in self.remote_jobs:
                        _,job = self.remote_jobs[identity]
                        if not job.done():
                            continue
                        del self.remote_jobs[identity]
                        parts,dims = job.result()
                        self.remote_uploads[identity] = (peer.model,[p for p in parts if len(p.indexes)],[],dims[1])
                    _,parts,drawables,height = self.remote_uploads[identity]
                    while len(drawables)<len(parts) and perf_counter()<budget:
                        drawables.append(self.pipeline.upload(parts[len(drawables)]))
                    if len(drawables)!=len(parts):
                        continue
                    del self.remote_uploads[identity]
                    saved = (peer.model,target.copy(),peer.yaw,drawables,height)
                except Exception:
                    LOG.warning("Could not prepare a remote vehicle",exc_info=True)
                    self.keep_remote_model(identity,None)
                    self.remote_failures[identity] = peer.model
                    continue
            model,point,yaw,drawables,height = saved
            delta = target-point
            alpha = 1.-math.exp(-dt*14.)
            if np.linalg.norm(delta)>80.:
                point = target
            else:
                point += delta*alpha
            yaw += math.atan2(math.sin(peer.yaw-yaw),math.cos(peer.yaw-yaw))*alpha
            self.remote_models[identity]=(model,point,yaw,drawables,height)
            transform=translation(point-offset) @ rotation(yaw)
            objects.extend((d,transform @ d.part.transform,None) for d in drawables)
            label=vp @ np.array((*(point-offset+(0.,height+.45,0.)),1.))
            if label[3]>.05 and all(abs(label[i])<label[3] for i in (0,1)):
                width,status_height=self.canvas.get_logical_size()
                self.remote_tags.append(((label[0]/label[3]+1.)*width*.5-23.,
                                         (1.-label[1]/label[3])*status_height*.5,f"GT-{identity[:5]}"))
        all_remote = set(self.remote_models) | set(self.remote_jobs) | set(self.remote_uploads) | set(self.remote_failures)
        for identity in all_remote-valid:
            self.keep_remote_model(identity,None)

    def keep_remote_model(self, identity, expected):
        saved = self.remote_models.get(identity)
        if saved and saved[0]!=expected:
            for drawable in self.remote_models.pop(identity)[3]:
                self.pipeline.release(drawable)
        job = self.remote_jobs.get(identity)
        if job and job[0]!=expected:
            self.remote_jobs.pop(identity)[1].cancel()
        pending = self.remote_uploads.get(identity)
        if pending and pending[0]!=expected:
            for drawable in self.remote_uploads.pop(identity)[2]:
                self.pipeline.release(drawable)
        if self.remote_failures.get(identity)!=expected:
            self.remote_failures.pop(identity,None)

    def traffic_objects(self, objects, position, offset, dt, moment):
        lanes = [lane for chunk in self.stream.loaded.values() for lane in chunk.lanes]
        self.traffic.update(dt,moment,position,lanes,limit=self.traffic_limit)
        active = {id(car) for car in self.traffic.cars}
        for key in tuple(self.traffic_models):
            if key not in active:
                for drawable in self.traffic_models.pop(key):
                    self.pipeline.release(drawable)
        for car in self.traffic.cars:
            key = id(car)
            if key not in self.traffic_models:
                parts, _ = load_model("car","sport-car")
                self.traffic_models[key] = [self.pipeline.upload(p) for p in parts if len(p.indexes)]
            point,yaw,pitch = car.lane.at(car.along)
            model = translation(point-offset) @ rotation(yaw,pitch)
            objects.extend((d,model @ d.part.transform,car.color) for d in self.traffic_models[key])
        visible = set()
        for tile,chunk in self.stream.loaded.items():
            for i,(point,direction,signal) in enumerate(chunk.signals):
                if np.linalg.norm(point-position)>220.:
                    continue
                key = (tile,i)
                visible.add(key)
                if key not in self.signal_models:
                    ring=[(.079*math.cos(t),.079*math.sin(t),0.) for t in np.arange(12)*math.tau/12]
                    indices=[index for j in range(12) for index in (12,j,(j+1)%12)]
                    self.signal_models[key] = self.pipeline.upload(part(
                        ring+[(0,0,0)],indices,Material(paint=True),
                    ))
                color, delta = {"red":(RED,.19),"yellow":(YELLOW,0.),"green":(GREEN,-.19)}[signal_phase(signal,moment)]
                position_on_head = point+(direction[0]*.06,delta,direction[1]*.06)
                transform = translation(position_on_head-offset) @ rotation(math.atan2(direction[0],direction[1]))
                objects.append((self.signal_models[key],transform,(*color,1.)))
        for key in tuple(self.signal_models):
            if key not in visible:
                self.pipeline.release(self.signal_models.pop(key))

    def draw(self):
        now = perf_counter()
        delta = max(.001,now-self.last_time)
        dt = min(delta,.10)
        self.frame_rate += (1/delta-self.frame_rate)*min(1.,dt*3)
        self.last_time = now
        width,height = self.canvas.get_physical_size()
        if width < 1 or height < 1:
            return
        inputs, commands = self.controls()
        if self.canvas.get_closed():
            return
        position = self.position()
        self.update_stream(position)
        if not self.ready and not self.terrain_error and self.spawn_tile in self.terrain and self.spawn_tile not in self.terrain_uploads:
            self.initialize_player()
        position = self.position()
        current_tile = self.stream.tile_at(position[0],position[2]) if self.ready else None
        self.waiting_terrain = self.ready and current_tile not in self.stream.loaded
        if self.waiting_terrain and current_tile in self.stream.errors:
            self.menu_open = True
            self.frontend.tab = "World"
        if self.ready and not self.menu_open and not self.waiting_terrain:
            if not inputs:
                inputs = {"throttle":0,"brake":0,"steer":0,"hand":False,"roll":0,"pitch":0,"rudder":0}
            if self.smoke:
                inputs = {"throttle":1,"brake":0,"steer":0,"hand":False,
                          "roll":0,"pitch":0,"rudder":0}
            self.accumulator += dt
            count = min(12,int(self.accumulator/FIXED_STEP))
            if count or any(commands.values()):
                if imgui.get_io().want_text_input:
                    inputs = {"throttle":0,"brake":0,"steer":0,"hand":False,
                              "roll":0,"pitch":0,"rudder":0}
                before = self.position()
                model_state = self.sim.state
                if commands.get("reset"):
                    x,z = self.spawn[:2]
                    self.camera_eye = self.camera_target = None
                else:
                    x,z = before[0],before[2]
                try:
                    state = self.sim.step(self.surfaces(x,z,max(22.,abs(model_state["v"])*.13+12)),
                                          inputs,count,0.,commands)
                    if not all(math.isfinite(state[key]) for key in ("x","z","v","yaw")):
                        raise ValueError("Non-finite vehicle state")
                except Exception:
                    if self.smoke:
                        raise
                    LOG.exception("Driving session interrupted")
                    self.ready = False
                    self.menu_open = True
                    self.session_started = False
                    self.frontend.tab = "World"
                    self.last_ground = None
                    self.load_error = "Session interrupted. Try again to reset."
                    self.accumulator = 0.
                    return
                self.steps_checked += count
                if self.kind == "car":
                    self.wheel_phase += self.sim.state["v"]*count*FIXED_STEP / self.spec["radius"]
                self.accumulator -= count*FIXED_STEP
            position = self.position()
            state = self.sim.state
            self.audio.update(state,self.spec,self.kind=="plane",self.camera==1)
            if self.lobby.room:
                lat,lon = self.projection.gps(position[0],position[2])
                self.lobby.send(self.kind,self.spec["id"],lat,lon,position[1],state["yaw"],state["v"])
        elif self.menu_open:
            self.audio.params = (0.,0.,0.,0.,0.,0.)
        offset = self.origin.update(position)
        position,render_state = self.render_state()
        eye,target,pose = self.view(position,render_state,dt)
        view = look_at(eye-offset,target-offset)
        vp = perspective(63.,width/height) @ view
        objects = []
        planes = frustum_planes(vp)
        for origin,drawables in self.terrain.values():
            shift = origin-offset
            transform = translation(shift)
            objects.extend((d,transform,None) for d in drawables
                           if sphere_visible(planes,d.part.bounds_center+shift,d.part.bounds_radius))
        if self.ready and self.kind == "car" and not self.smoke and not self.menu_open and self.preferences.traffic and not self.waiting_terrain:
            self.traffic_objects(objects,position,offset,dt,now-self.start_time)
        if self.ready and (self.menu_open or (self.camera != 1 and (self.kind == "plane" or self.camera != 3))):
            root = translation(position-offset) @ pose
            paint = (*self.paint,1.) if self.apply_paint else None
            for d in self.vehicle:
                p = d.part
                transform = p.transform
                if p.pivot is not None and self.kind == "car":
                    steer = self.sim.state["steer"] if p.pivot[2] > 0 else 0.
                    transform = (translation(p.pivot) @ rotation(steer,self.wheel_phase)
                                 @ translation(-p.pivot) @ transform)
                objects.append((d,root @ transform,paint))
        if not self.menu_open and (self.lobby.room or self.remote_models or self.remote_jobs or self.remote_uploads):
            self.multiplayer_objects(objects,position,offset,vp,dt)
        elif self.menu_open:
            self.remote_tags.clear()
        sun = (math.cos(self.sun_angle)*.8,math.sin(self.sun_angle),math.cos(self.sun_angle)*.6,1.45)
        showroom = self.menu_open and self.frontend.tab == "Garage" and self.ready
        menu_backdrop = self.menu_open and not showroom
        if showroom:
            if self.showroom_floor is None:
                points = [(-190,-.06,-190),(-190,-.06,190),(190,-.06,190),(190,-.06,-190)]
                self.showroom_floor = self.pipeline.upload(part(
                    points,[0,1,2,0,2,3],Material(color=(.11,.14,.17,1.),roughness=.34,metalness=.22),
                    name="showroom-floor"
                ))
            length = self.dimensions[2]
            time = 0. if self.preferences.reduce_motion else now-self.start_time
            angle = -.58+math.sin(time*.22)*.25
            stage = rotation(angle)
            eye = np.array((0.,max(1.65,length*.20),max(7.,length*1.12)))
            target = np.array((-.30*length,self.dimensions[1]*.43,0.))
            vp = perspective(57.,width/height) @ look_at(eye,target)
            paint = (*self.paint,1.) if self.apply_paint else None
            objects = [(self.showroom_floor,translation((0.,0.,0.)),None)]
            objects.extend((vehicle,stage@vehicle.part.transform,paint) for vehicle in self.vehicle)
            sun = (.38,.78,.50,2.0)
        self.pipeline.draw(vp,eye if showroom else eye-offset,sun,
                           (0. if menu_backdrop and self.preferences.reduce_motion else now-self.start_time,
                            .06 if showroom else self.weather,offset[0],offset[2]),
                           [] if menu_backdrop else objects,menu_backdrop=menu_backdrop,quick_preview=self.menu_open,showroom=showroom)
        self.gui.render()
        marker = os.environ.pop("GT_UPDATE_READY",None) if self.ready and self.frames>=10 else None
        if marker:
            from pathlib import Path
            path = Path(marker)
            if path.parent == STATE and path.name.startswith("update-") and path.suffix == ".ready":
                path.touch()
        self.frames += 1
        if self.smoke and self.ready and self.steps_checked >= 60:
            if not np.all(np.isfinite(position)) or self.sim.state["v"] <= 0.:
                raise RuntimeError(f"Failed to move the original {self.kind} in the native window")
            result = {"frames": self.frames, "physics_steps": self.steps_checked,
                      "speed_mps": self.sim.state["v"], "vehicle": self.spec["id"],
                      "location": self.location_name, "gpu": dict(self.pipeline.adapter.info)}
            (STATE / f"smoke-{self.kind}.json").write_text(json.dumps(result,indent=2),encoding="utf-8")
            self.canvas.close()
        elif self.smoke and now - self.start_time > 55:
            raise RuntimeError(f"Smoke test timed out: {self.load_error or (self.stream.errors if self.stream else self.location_name)}")

    def close(self):
        if not self.smoke:
            self.save_preferences()
        if not self.smoke and self.preferences.auto_install and self.updates.staged:
            self.updates.restart(relaunch=False)
        self.updates.close()
        self.checkout.close()
        self.lobby.leave()
        self.audio.close()
        self.sim.close()
        if self.stream:
            self.stream.close()
        if self.region_job:
            self.region_job.cancel()
        self.clear_vehicle_request()


def main():
    parser = argparse.ArgumentParser(description=PRODUCT)
    parser.add_argument("--version",action="version",version=VERSION)
    parser.add_argument("--smoke-test", action="store_true")
    parser.add_argument("--vehicle", choices=("car","plane"), default="car")
    parser.add_argument("--location",type=int,choices=range(len(LOCATIONS)),default=0)
    parser.add_argument("--japan",choices=[r["id"] for r in REGIONS])
    parser.add_argument("--drive-now",action="store_true")
    parser.add_argument("--safe-mode",action="store_true")
    args = parser.parse_args()
    STATE.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(filename=STATE/"gt.log",level=logging.INFO,encoding="utf-8",
                        format="%(asctime)s %(levelname)s %(message)s")
    os.environ.setdefault("WGPU_LOG_LEVEL","warn")
    recovery = SessionRecovery(not args.smoke_test)
    args.recovered = recovery.recovered
    set_identity()
    canvas = RenderCanvas(title=f"{PRODUCT}  |  {VERSION}", size=(1280,720), update_mode="continuous", max_fps=60, vsync=False)
    try:
        game = Game(canvas,args)
    except Exception:
        recovery.close(False)
        canvas.close()
        raise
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
        try:
            game.close()
        finally:
            recovery.close(error is None)
    if error is not None:
        raise error


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        LOG.exception(f"{PRODUCT} stopped")
        if not getattr(sys,"stderr",None) and "--smoke-test" not in sys.argv:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None,f"{exc}\n\nLog file: {STATE / 'gt.log'}",PRODUCT,0x10)
        raise SystemExit(1) from exc
