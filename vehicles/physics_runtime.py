"""Native 120 Hz vehicle physics runtime bridging original JS driving/flight scripts with physics_bvh.py."""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass, field

from engine.math3d import slerp_angles
from engine.paths import resolve_asset
from engine.physics_bvh import CollisionWorld

try:
    from py_mini_racer import MiniRacer  # type: ignore
except Exception:
    MiniRacer = None  # type: ignore

JS_MODULES = [
    "data.js",
    "collisions.js",
    "economy.js",
    "tuning.js",
    "fleet.js",
    "autoland.js",
    "physics.js",
    "flight.js",
    "camera-rig.js",
]

_IMPORT_RE = re.compile(r"^\s*import\s+[\s\S]*?from\s+['\"][^'\"]+['\"]\s*;?\s*$", re.MULTILINE)
_EXPORT_RE = re.compile(r"^\s*export\s+(?=(?:const|let|var|function|async\s+function|class)\b)", re.MULTILINE)


def _strip_esm(source: str) -> str:
    cleaned = _IMPORT_RE.sub("", source)
    cleaned = _EXPORT_RE.sub("", cleaned)
    return cleaned


@dataclass
class VehiclePhysicsRuntime:
    """Runs unmodified original car/plane JS physics at 120 Hz backed by physics_bvh.py."""

    collision_world: CollisionWorld
    kind: str = "car"
    vehicle_id: str = "vesper"
    state: dict = field(default_factory=dict)
    catalog: dict = field(default_factory=dict)
    _vm: object | None = None
    _smooth_pitch: float = 0.0
    _smooth_roll: float = 0.0
    _airports_js: list[dict] = field(default_factory=list)

    def __post_init__(self) -> None:
        self._load_catalog_and_vm()

    def _load_catalog_and_vm(self) -> None:
        if MiniRacer is not None:
            try:
                vm = MiniRacer()
                for mod in JS_MODULES:
                    src = resolve_asset("dist", mod).read_text(encoding="utf-8")
                    vm.eval(_strip_esm(src))
                course_src = resolve_asset("vehicles", "native-course.js").read_text(encoding="utf-8")
                vm.eval(course_src)
                self._vm = vm
                self.catalog = json.loads(vm.eval("JSON.stringify(nativeCatalog())"))
                return
            except Exception as exc:
                print(f"[PhysicsRuntime] MiniRacer fallback active: {exc}")
        self._vm = None
        self.catalog = self._fallback_catalog()

    def _fallback_catalog(self) -> dict:
        data_txt = resolve_asset("dist", "data.js").read_text(encoding="utf-8")
        fleet_txt = resolve_asset("dist", "fleet.js").read_text(encoding="utf-8")
        cars = []
        for m in re.finditer(r"\[\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)", data_txt):
            cars.append({
                "id": m.group(1), "name": m.group(2), "model": m.group(3), "type": m.group(4),
                "hp": int(m.group(5)), "mass": int(m.group(6)), "top": int(m.group(7)),
                "redline": 7500, "idle": 850, "profile": "super",
            })
        planes = []
        for m in re.finditer(r"\{id:'([^']+)'[^}]*name:'([^']+)'[^}]*length:([\d.]+)", fleet_txt):
            planes.append({"id": m.group(1), "name": m.group(2), "length": float(m.group(3)), "rotate": 67, "max": 220})
        return {"car": cars, "plane": planes}

    def start(
        self,
        kind: str,
        vehicle_id: str,
        stand: tuple[float, float, float] = (0.0, 0.0, 0.0),
        airports: list[dict] | None = None,
        dimensions: tuple[float, float, float] = (1.95, 1.4, 4.6),
        tuning: dict | None = None,
    ) -> dict:
        self.kind = kind
        self.vehicle_id = vehicle_id
        self._airports_js = airports or [
            {"code": "KMSP", "active": "12R/30L", "runways": [{"name": "12R/30L", "a": [-800, 0], "b": [2200, 0], "width": 60.96}]}
        ]
        tris, walls = self.collision_world.query_nearby_for_js(stand[0], stand[1], radius=85.0)
        y0, _, _, _ = self.collision_world.raycast_surface(stand[0], stand[1])
        surfaces = {
            "triangles": tris,
            "walls": walls,
            "stand": [float(stand[0]), float(stand[1]), float(stand[2])],
            "airports": self._airports_js,
            "fallback": float(y0),
        }
        if self._vm is not None:
            raw = self._vm.eval(
                f"JSON.stringify(nativeStart({json.dumps(kind)}, {json.dumps(vehicle_id)}, "
                f"{json.dumps(surfaces)}, {json.dumps(self._airports_js[0])}, "
                f"{json.dumps(list(dimensions))}, {json.dumps(tuning or {})}))"
            )
            self.state = json.loads(raw)
        else:
            self.state = {
                "x": float(stand[0]),
                "y": float(y0 + 0.17),
                "z": float(stand[1]),
                "yaw": float(stand[2]),
                "pitch": 0.0,
                "roll": 0.0,
                "bank": 0.0,
                "v": 0.0,
                "lateral": 0.0,
                "rpm": 850.0,
                "gear": 1,
                "throttle": 0.0,
                "brake": 0.0,
                "steer": 0.0,
                "grounded": True,
                "aircraft": kind == "plane",
                "flaps": 10.0 if kind == "plane" else 0.0,
                "gearExtension": 1.0,
            }
        self._smooth_pitch = float(self.state.get("pitch", 0.0))
        self._smooth_roll = float(self.state.get("bank", self.state.get("roll", 0.0)))
        return self.state

    def step(
        self,
        substeps: int,
        inputs: dict,
        wet: float = 0.0,
        commands: dict | None = None,
    ) -> dict:
        substeps = max(1, min(int(substeps), 12))
        x = float(self.state.get("x", 0.0))
        z = float(self.state.get("z", 0.0))
        y_curr = self.state.get("y")
        y_bvh, surf_type, sx, sz = self.collision_world.raycast_surface(x, z, previous_y=y_curr)
        tris, walls = self.collision_world.query_nearby_for_js(x, z, radius=55.0)
        surfaces = {"triangles": tris, "walls": walls, "fallback": float(y_bvh)}

        if self._vm is not None:
            raw = self._vm.eval(
                f"JSON.stringify(nativeStep({json.dumps(surfaces)}, {json.dumps(inputs)}, "
                f"{substeps}, {float(wet)}, {json.dumps(commands or {})}))"
            )
            self.state = json.loads(raw)
        else:
            dt = substeps / 120.0
            self._fallback_step(dt, inputs, y_bvh)

        # Smooth 0.12s slerp car pitch/roll onto BVH surface normal so bridge ramps & runways never jitter
        if self.kind != "plane":
            yaw = float(self.state.get("yaw", 0.0))
            fx, fz = math.sin(yaw), math.cos(yaw)
            rx, rz = math.cos(yaw), -math.sin(yaw)
            fwd_slope = sx * fx + sz * fz
            lat_slope = sx * rx + sz * rz
            target_pitch = -math.atan(max(-0.45, min(0.45, fwd_slope)))
            target_roll = math.atan(max(-0.35, min(0.35, lat_slope)))
            self._smooth_pitch, self._smooth_roll = slerp_angles(
                (self._smooth_pitch, self._smooth_roll),
                (target_pitch, target_roll),
                substeps / 120.0,
                tau=0.12,
            )
            self.state["pitch"] = self._smooth_pitch
            self.state["roll"] = self._smooth_roll
            if self.state.get("y", y_bvh) < y_bvh - 0.15:
                self.state["y"] = float(y_bvh)
        return self.state

    def _fallback_step(self, dt: float, inputs: dict, ground_y: float) -> None:
        s = self.state
        if self.kind == "plane":
            thr = float(inputs.get("throttle", 0.0))
            s["throttle"] = max(0.0, min(1.0, s.get("throttle", 0.0) + thr * dt * 0.6))
            s["v"] = max(0.0, min(230.0, s.get("v", 0.0) + (s["throttle"] * 18.0 - 0.008 * s.get("v", 0.0) ** 2) * dt))
            s["pitch"] = max(-0.45, min(0.45, s.get("pitch", 0.0) + float(inputs.get("pitch", 0.0)) * dt * 0.8))
            s["bank"] = max(-0.65, min(0.65, s.get("bank", 0.0) + float(inputs.get("roll", 0.0)) * dt * 1.1))
            s["yaw"] += (-s["bank"] * 0.45 + float(inputs.get("rudder", 0.0)) * 0.4) * dt
            horiz = s["v"] * math.cos(s["pitch"])
            s["x"] += math.sin(s["yaw"]) * horiz * dt
            s["z"] += math.cos(s["yaw"]) * horiz * dt
            s["y"] = max(ground_y + 0.2, s.get("y", ground_y) + s["v"] * math.sin(s["pitch"]) * dt)
            s["grounded"] = s["y"] <= ground_y + 0.35
        else:
            thr = float(inputs.get("throttle", 0.0))
            brk = float(inputs.get("brake", 0.0))
            str_in = float(inputs.get("steer", 0.0))
            v = float(s.get("v", 0.0))
            v += (thr * 16.0 - brk * 24.0 - v * 0.03) * dt
            v = max(-22.0, min(95.0, v))
            s["v"] = v
            s["steer"] = str_in
            s["yaw"] += str_in * max(-1.0, min(1.0, v / 10.0)) * 1.8 * dt
            s["x"] += math.sin(s["yaw"]) * v * dt
            s["z"] += math.cos(s["yaw"]) * v * dt
            s["y"] = ground_y
            s["rpm"] = 850.0 + abs(v) * 110.0

    def shift_origin(self, dx: float, dz: float) -> None:
        if "x" in self.state:
            self.state["x"] = float(self.state["x"]) + dx
        if "z" in self.state:
            self.state["z"] = float(self.state["z"]) + dz
        if self._vm is not None:
            self._vm.eval(f"if (vehicle && vehicle.state) {{ vehicle.state.x += {dx}; vehicle.state.z += {dz}; }}")
