"""Ambient AI traffic simulator using preserved vehicle meshes along local road splines."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
import numpy as np

from engine.math3d import FloatingOrigin, model_trs
from engine.mesh import PackedMesh
from vehicles.models import load_car_rig


@dataclass
class TrafficAgent:
    x: float
    y: float
    z: float
    yaw: float
    speed: float
    axis_x: bool
    mesh: PackedMesh


class TrafficManager:
    """Drives lightweight ambient traffic vehicles with zero collision hitboxes."""

    def __init__(self, car_catalog: list[dict]) -> None:
        self.agents: list[TrafficAgent] = []
        sample_specs = [c for c in car_catalog if c["id"] in ("kestrel", "delivery-truck", "city-bus", "executive")][:3]
        self._sample_meshes: list[PackedMesh] = []
        for spec in sample_specs:
            try:
                rig = load_car_rig(spec)
                if rig.body_meshes:
                    self._sample_meshes.append(rig.body_meshes[0])
            except Exception:
                pass

    def populate_around(self, center_y: float = 0.0, count: int = 8) -> None:
        self.agents.clear()
        if not self._sample_meshes:
            return
        for i in range(count):
            axis_x = (i % 2) == 0
            lane = ((i // 2) - 1.5) * 180.0
            offset = (i * 95.0) - 350.0
            x, z = (offset, lane) if axis_x else (lane, offset)
            yaw = math.pi * 0.5 if axis_x else 0.0
            mesh = self._sample_meshes[i % len(self._sample_meshes)]
            self.agents.append(TrafficAgent(x=x, y=center_y, z=z, yaw=yaw, speed=14.0 + (i % 3) * 3.5, axis_x=axis_x, mesh=mesh))

    def step(self, dt: float) -> list[tuple[PackedMesh, np.ndarray]]:
        out: list[tuple[PackedMesh, np.ndarray]] = []
        for a in self.agents:
            if a.axis_x:
                a.x += a.speed * dt
                if a.x > 600.0:
                    a.x = -600.0
            else:
                a.z += a.speed * dt
                if a.z > 600.0:
                    a.z = -600.0
            out.append((a.mesh, model_trs((a.x, a.y, a.z), yaw=a.yaw)))
        return out
