"""Vegetation Exclusion Mask rasterizer, Cubic-Bezier grass candidates, multi-species trees, and 3D signs."""

from __future__ import annotations

import math
import numpy as np

from engine.mesh import PackedMesh, pack_vertices
from engine.math3d import FloatingOrigin
from .data_streamer import WorldChunkData
from .mesher_cities import BuiltWorldChunk, _sample_elevation


def rasterize_exclusion_mask(
    exclusion_rects: list[tuple[float, float, float, float]],
    span_m: float,
    res: int = 256,
) -> np.ndarray:
    """Rasterize roads, runways, taxiways, buildings, and driveways into [0,1] exclusion mask."""
    mask = np.zeros((res, res), dtype=np.float32)
    half = span_m * 0.5
    for x0, z0, x1, z1 in exclusion_rects:
        ix0 = max(0, min(res - 1, int(((x0 + half) / span_m) * res)))
        ix1 = max(0, min(res - 1, int(((x1 + half) / span_m) * res)))
        iz0 = max(0, min(res - 1, int(((z0 + half) / span_m) * res)))
        iz1 = max(0, min(res - 1, int(((z1 + half) / span_m) * res)))
        if ix1 >= ix0 and iz1 >= iz0:
            mask[iz0 : iz1 + 1, ix0 : ix1 + 1] = 1.0
    return np.ascontiguousarray(mask)


def build_vegetation_and_signs(
    chunk: WorldChunkData,
    built: BuiltWorldChunk,
    origin: FloatingOrigin,
) -> tuple[list[PackedMesh], np.ndarray]:
    """Build multi-species trees (Oak/Maple, Pine, Palm), 3D signs, and Vegetation Exclusion Mask (all non-solid)."""
    meshes: list[PackedMesh] = []
    span = chunk.grid_span_m
    mask = rasterize_exclusion_mask(built.exclusion_rects, span)

    # 1. Multi-species trees (non-solid: zero collision bodies added to physics_bvh)
    t_pts, t_cols, t_idx = [], [], []
    is_tropical = abs(chunk.center_lat) < 30.0
    for ti, (tlat, tlon, height) in enumerate(chunk.canopy_points):
        tx, tz = origin.latlon_to_local(tlat, tlon)
        # Skip if masked by road/runway/building
        u = int(max(0, min(255, ((tx + span * 0.5) / span) * 255)))
        v = int(max(0, min(255, ((tz + span * 0.5) / span) * 255)))
        if mask[v, u] > 0.35:
            continue
        gy = _sample_elevation(chunk.elevation_grid, span, tx, tz)
        species = 2 if is_tropical else (ti % 2)  # 0=Oak/Maple, 1=Pine, 2=Palm
        _append_tree_mesh(tx, gy, tz, height, species, t_pts, t_cols, t_idx)

    if t_idx:
        tp = np.asarray(t_pts, dtype=np.float32)
        tc = np.asarray(t_cols, dtype=np.float32)
        ti_arr = np.asarray(t_idx, dtype=np.uint32)
        v, i = pack_vertices(tp, None, None, tc, ti_arr)
        meshes.append(PackedMesh(vertices=v, indices=i, name="trees_canopy", roughness=0.78))

    # 2. Mapillary / Overture 3D Traffic, Highway Gantry & Glowing Storefront Signs (non-solid)
    s_pts, s_cols, s_idx = [], [], []
    for s in chunk.signs:
        sx, sz = origin.latlon_to_local(s["lat"], s["lon"])
        gy = _sample_elevation(chunk.elevation_grid, span, sx, sz)
        kind = s.get("kind", "stop")
        if kind == "gantry":
            _append_box(sx, gy + 5.8, sz, 11.0, 2.2, 0.35, (0.06, 0.42, 0.22), s_pts, s_cols, s_idx)
            _append_box(sx - 5.2, gy + 3.0, sz, 0.3, 6.0, 0.3, (0.62, 0.65, 0.68), s_pts, s_cols, s_idx)
            _append_box(sx + 5.2, gy + 3.0, sz, 0.3, 6.0, 0.3, (0.62, 0.65, 0.68), s_pts, s_cols, s_idx)
        elif kind == "storefront":
            _append_box(sx, gy + 3.4, sz, 3.6, 0.9, 0.22, (0.98, 0.72, 0.24), s_pts, s_cols, s_idx)
        else:
            _append_box(sx, gy + 1.3, sz, 0.10, 2.6, 0.10, (0.65, 0.67, 0.70), s_pts, s_cols, s_idx)
            _append_box(sx, gy + 2.5, sz, 0.75, 0.75, 0.08, (0.85, 0.12, 0.12), s_pts, s_cols, s_idx)

    if s_idx:
        sp = np.asarray(s_pts, dtype=np.float32)
        sc = np.asarray(s_cols, dtype=np.float32)
        si_arr = np.asarray(s_idx, dtype=np.uint32)
        v, i = pack_vertices(sp, None, None, sc, si_arr)
        meshes.append(PackedMesh(vertices=v, indices=i, name="signs_3d", roughness=0.32, emissive=0.18))

    return meshes, mask


def build_grass_candidates(
    chunk: WorldChunkData,
    mask: np.ndarray,
    count_per_axis: int = 96,
) -> np.ndarray:
    """Build GPU GrassBlade candidates (8 float32s per blade) filtered by terrain bounds."""
    span = float(chunk.grid_span_m)
    half = span * 0.5
    rng = np.random.default_rng(int(abs(chunk.center_lat * 1000.0 + chunk.center_lon * 1000.0)) & 0xFFFFFFFF)
    xs = np.linspace(-min(half * 0.45, 280.0), min(half * 0.45, 280.0), count_per_axis, dtype=np.float32)
    zs = np.linspace(-min(half * 0.45, 280.0), min(half * 0.45, 280.0), count_per_axis, dtype=np.float32)
    gx, gz = np.meshgrid(xs, zs)
    gx = gx.ravel() + rng.uniform(-1.8, 1.8, size=gx.size).astype(np.float32)
    gz = gz.ravel() + rng.uniform(-1.8, 1.8, size=gz.size).astype(np.float32)

    mres = mask.shape[0]
    u = np.clip(((gx + half) / span) * (mres - 1), 0, mres - 1).astype(np.int32)
    v = np.clip(((gz + half) / span) * (mres - 1), 0, mres - 1).astype(np.int32)
    keep = mask[v, u] <= 0.35
    gx = gx[keep]
    gz = gz[keep]
    if gx.size == 0:
        return np.zeros((0, 8), dtype=np.float32)

    gy = np.array([_sample_elevation(chunk.elevation_grid, span, float(x), float(z)) for x, z in zip(gx, gz)], dtype=np.float32)
    blades = np.zeros((gx.size, 8), dtype=np.float32)
    blades[:, 0] = gx
    blades[:, 1] = gz
    blades[:, 2] = gy
    blades[:, 3] = rng.uniform(0.75, 1.35, size=gx.size).astype(np.float32)
    blades[:, 4] = rng.uniform(0.0, math.tau, size=gx.size).astype(np.float32)
    blades[:, 5] = rng.uniform(0.25, 1.0, size=gx.size).astype(np.float32)
    blades[:, 6] = 1.0
    blades[:, 7] = (rng.random(gx.size) < 0.25).astype(np.float32)
    return np.ascontiguousarray(blades, dtype=np.float32)


def _append_box(cx: float, cy: float, cz: float, w: float, h: float, d: float, col: tuple[float, float, float], pts: list, cols: list, idxs: list) -> None:
    hx, hy, hz = w * 0.5, h * 0.5, d * 0.5
    bi = len(pts)
    corners = [
        [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
        [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
    ]
    pts.extend(corners)
    cols.extend([list(col)] * 8)
    faces = [(0, 1, 2, 3), (5, 4, 7, 6), (4, 0, 3, 7), (1, 5, 6, 2), (3, 2, 6, 7), (4, 5, 1, 0)]
    for a, b, c, e in faces:
        idxs.extend([bi + a, bi + b, bi + c, bi + a, bi + c, bi + e])


def _append_tree_mesh(tx: float, ty: float, tz: float, height: float, species: int, pts: list, cols: list, idxs: list) -> None:
    # Trunk
    _append_box(tx, ty + height * 0.25, tz, 0.45, height * 0.5, 0.45, (0.36, 0.25, 0.16), pts, cols, idxs)
    if species == 2:  # Palm crown fronds
        crown_y = ty + height * 0.72
        for ang in range(0, 360, 60):
            rad = math.radians(ang)
            fx, fz = tx + math.cos(rad) * 1.9, tz + math.sin(rad) * 1.9
            _append_box(fx, crown_y, fz, 2.8, 0.35, 0.9, (0.16, 0.56, 0.18), pts, cols, idxs)
    elif species == 1:  # Pine cone tiers
        _append_box(tx, ty + height * 0.56, tz, height * 0.38, height * 0.32, height * 0.38, (0.09, 0.34, 0.14), pts, cols, idxs)
        _append_box(tx, ty + height * 0.80, tz, height * 0.24, height * 0.28, height * 0.24, (0.12, 0.40, 0.16), pts, cols, idxs)
    else:  # Oak / Maple broad canopy
        _append_box(tx, ty + height * 0.70, tz, height * 0.48, height * 0.42, height * 0.48, (0.18, 0.52, 0.14), pts, cols, idxs)
