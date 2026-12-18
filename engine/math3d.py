"""3D math utilities, Floating Origin ENU projection, and CSM matrix helpers."""

from __future__ import annotations

import math
from dataclasses import dataclass
import numpy as np

EARTH_RADIUS_M = 6378137.0


@dataclass
class FloatingOrigin:
    """Double-precision lat/lon anchor that re-centers local float32 space beyond 500m."""

    origin_lat: float = 44.8820
    origin_lon: float = -93.2218
    world_offset_x: float = 0.0
    world_offset_z: float = 0.0
    rebase_threshold_m: float = 500.0

    def latlon_to_local(self, lat: float, lon: float) -> tuple[float, float]:
        """Convert WGS84 lat/lon to local meters (+X east, -Z north / +Z south-screen)."""
        dlat = math.radians(lat - self.origin_lat)
        dlon = math.radians(lon - self.origin_lon)
        cos_lat = math.cos(math.radians(self.origin_lat))
        east = dlon * EARTH_RADIUS_M * cos_lat
        north = dlat * EARTH_RADIUS_M
        return float(east - self.world_offset_x), float(-north - self.world_offset_z)

    def local_to_latlon(self, x: float, z: float) -> tuple[float, float]:
        """Convert local meters back to WGS84 (lat, lon) in float64 precision."""
        east = float(x) + self.world_offset_x
        north = -(float(z) + self.world_offset_z)
        cos_lat = max(0.05, math.cos(math.radians(self.origin_lat)))
        lat = self.origin_lat + math.degrees(north / EARTH_RADIUS_M)
        lon = self.origin_lon + math.degrees(east / (EARTH_RADIUS_M * cos_lat))
        return lat, lon

    def maybe_rebase(self, player_x: float, player_z: float) -> tuple[float, float] | None:
        """Shift origin if local coordinates exceed 500m; return (dx, dz) delta applied."""
        if math.hypot(player_x, player_z) <= self.rebase_threshold_m:
            return None
        new_lat, new_lon = self.local_to_latlon(player_x, player_z)
        self.origin_lat = new_lat
        self.origin_lon = new_lon
        self.world_offset_x = 0.0
        self.world_offset_z = 0.0
        return (-player_x, -player_z)

    def teleport(self, lat: float, lon: float) -> None:
        self.origin_lat = float(lat)
        self.origin_lon = float(lon)
        self.world_offset_x = 0.0
        self.world_offset_z = 0.0


def normalize(v: np.ndarray) -> np.ndarray:
    n = float(np.linalg.norm(v))
    return v / n if n > 1e-8 else np.array([0.0, 1.0, 0.0], dtype=np.float32)


def perspective_matrix(fov_deg: float, aspect: float, near: float = 0.5, far: float = 30000.0) -> np.ndarray:
    """Right-handed perspective projection with wgpu [0, 1] depth range (near=0.5, far=30000.0)."""
    f = 1.0 / math.tan(math.radians(fov_deg) * 0.5)
    a = max(aspect, 0.1)
    m = np.zeros((4, 4), dtype=np.float32)
    m[0, 0] = f / a
    m[1, 1] = f
    m[2, 2] = far / (near - far)
    m[2, 3] = (far * near) / (near - far)
    m[3, 2] = -1.0
    return m


def look_at_matrix(eye: np.ndarray, target: np.ndarray, up: np.ndarray | None = None) -> np.ndarray:
    """Right-handed camera view matrix."""
    if up is None:
        up = np.array([0.0, 1.0, 0.0], dtype=np.float32)
    f = normalize(target - eye)
    s = normalize(np.cross(f, up))
    u = np.cross(s, f)
    m = np.eye(4, dtype=np.float32)
    m[0, :3] = s
    m[1, :3] = u
    m[2, :3] = -f
    m[0, 3] = -float(np.dot(s, eye))
    m[1, 3] = -float(np.dot(u, eye))
    m[2, 3] = float(np.dot(f, eye))
    return m


def ortho_matrix(left: float, right: float, bottom: float, top: float, near: float, far: float) -> np.ndarray:
    m = np.eye(4, dtype=np.float32)
    m[0, 0] = 2.0 / (right - left)
    m[1, 1] = 2.0 / (top - bottom)
    m[2, 2] = 1.0 / (near - far)
    m[0, 3] = -(right + left) / (right - left)
    m[1, 3] = -(top + bottom) / (top - bottom)
    m[2, 3] = near / (near - far)
    return m


def model_trs(pos: tuple[float, float, float], yaw: float = 0.0, pitch: float = 0.0, roll: float = 0.0, scale: float | tuple[float, float, float] = 1.0) -> np.ndarray:
    """Construct Y-up model matrix (Y=yaw, X=pitch, Z=roll) in column-major friendly float32."""
    cy, sy = math.cos(yaw), math.sin(yaw)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cr, sr = math.cos(roll), math.sin(roll)
    ry = np.array([[cy, 0, sy, 0], [0, 1, 0, 0], [-sy, 0, cy, 0], [0, 0, 0, 1]], dtype=np.float32)
    rx = np.array([[1, 0, 0, 0], [0, cp, -sp, 0], [0, sp, cp, 0], [0, 0, 0, 1]], dtype=np.float32)
    rz = np.array([[cr, -sr, 0, 0], [sr, cr, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], dtype=np.float32)
    if isinstance(scale, (int, float)):
        sx = sy_s = sz = float(scale)
    else:
        sx, sy_s, sz = float(scale[0]), float(scale[1]), float(scale[2])
    s = np.diag([sx, sy_s, sz, 1.0]).astype(np.float32)
    mat = ry @ rx @ rz @ s
    mat[0, 3], mat[1, 3], mat[2, 3] = float(pos[0]), float(pos[1]), float(pos[2])
    return mat


def slerp_angles(current: tuple[float, float], target: tuple[float, float], dt: float, tau: float = 0.12) -> tuple[float, float]:
    """Smoothly interpolate pitch & roll toward terrain normal over 0.12s without snapping."""
    alpha = 1.0 - math.exp(-dt / max(tau * 0.35, 1e-4))
    return (
        current[0] + (target[0] - current[0]) * alpha,
        current[1] + (target[1] - current[1]) * alpha,
    )


def build_csm_matrices(eye: np.ndarray, sun_dir: np.ndarray, radii: tuple[float, float, float] = (45.0, 220.0, 1100.0)) -> list[np.ndarray]:
    """Build 3 texel-snapped orthographic directional light matrices around camera."""
    ldir = normalize(sun_dir)
    up = np.array([0.0, 0.0, 1.0], dtype=np.float32) if abs(ldir[1]) > 0.96 else np.array([0.0, 1.0, 0.0], dtype=np.float32)
    mats = []
    for r in radii:
        light_pos = eye + ldir * (r * 1.5)
        view = look_at_matrix(light_pos, eye, up)
        proj = ortho_matrix(-r, r, -r, r, 0.5, r * 3.5)
        mats.append((proj @ view).T.copy())
    return mats
