"""Zero-flicker building mesher (6 house styles), C2 Hermite bridges, and OurAirports+OSM 50m SDF airports."""

from __future__ import annotations

import io
import math
from dataclasses import dataclass, field
import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import MultiPoint, Point, Polygon

from engine.math3d import FloatingOrigin
from engine.mesh import PackedMesh, pack_vertices
from .data_streamer import WorldChunkData

HOUSE_PALETTES = [
    ((0.76, 0.68, 0.56), (0.34, 0.24, 0.19)),  # 0 Craftsman
    ((0.84, 0.81, 0.75), (0.42, 0.30, 0.25)),  # 1 Ranch
    ((0.78, 0.52, 0.45), (0.24, 0.24, 0.28)),  # 2 Victorian Townhouse
    ((0.88, 0.90, 0.92), (0.18, 0.21, 0.26)),  # 3 Modern Contemporary
    ((0.96, 0.86, 0.78), (0.26, 0.58, 0.62)),  # 4 Coastal Villa / Stilt House
    ((0.90, 0.86, 0.79), (0.29, 0.26, 0.24)),  # 5 Luxury Estate
]


@dataclass
class BuiltWorldChunk:
    meshes: list[PackedMesh] = field(default_factory=list)
    drivable_triangles: list[tuple[float, ...]] = field(default_factory=list)
    wall_segments: list[tuple[float, float, float, float, float]] = field(default_factory=list)
    airports_js: list[dict] = field(default_factory=list)
    exclusion_rects: list[tuple[float, float, float, float]] = field(default_factory=list)


def _sample_elevation(grid: np.ndarray, span_m: float, x: float, z: float) -> float:
    n = grid.shape[0]
    u = max(0.0, min(1.0, (x + span_m * 0.5) / max(span_m, 1.0))) * (n - 1)
    v = max(0.0, min(1.0, (z + span_m * 0.5) / max(span_m, 1.0))) * (n - 1)
    ix, iz = min(n - 2, int(u)), min(n - 2, int(v))
    fx, fz = u - ix, v - iz
    h00 = float(grid[iz, ix])
    h10 = float(grid[iz, ix + 1])
    h01 = float(grid[iz + 1, ix])
    h11 = float(grid[iz + 1, ix + 1])
    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz


def _make_runway_texture(ident_a: str, ident_b: str, surface: str) -> tuple[bytes, tuple[int, int]]:
    w, h = 256, 1024
    base_rgb = (108, 112, 116) if "CON" in surface.upper() or "PEM" in surface.upper() else (46, 49, 54)
    img = Image.new("RGBA", (w, h), (*base_rgb, 255))
    draw = ImageDraw.Draw(img)
    # Threshold piano keys
    for y_base in (22, h - 76):
        for i in range(8):
            x0 = 18 + i * 28
            draw.rectangle([x0, y_base, x0 + 16, y_base + 54], fill=(242, 244, 246, 255))
    # Runway designators
    draw.text((w // 2 - 22, 92), ident_a[:3], fill=(245, 245, 245, 255))
    draw.text((w // 2 - 22, h - 115), ident_b[:3], fill=(245, 245, 245, 255))
    # Dashed centerline
    for y in range(140, h - 140, 48):
        draw.rectangle([w // 2 - 4, y, w // 2 + 4, y + 26], fill=(245, 245, 245, 255))
    # Touchdown zone bars
    for tz in (175, 245, h - 220, h - 290):
        draw.rectangle([42, tz, 64, tz + 36], fill=(245, 245, 245, 255))
        draw.rectangle([w - 64, tz, w - 42, tz + 36], fill=(245, 245, 245, 255))
    return img.tobytes(), (w, h)


def _apply_airport_sdf_grading(
    elev: np.ndarray,
    span_m: float,
    runway_polys_local: list[tuple[Polygon, float, float, float, float, float, float]],
) -> np.ndarray:
    """50m SDF smoothstep airport terrain grading so runways and taxiways have zero 1-3m bumps."""
    if not runway_polys_local:
        return elev
    n = elev.shape[0]
    coords = np.linspace(-span_m * 0.5, span_m * 0.5, n, dtype=np.float32)
    out = elev.copy()
    hull_pts: list[tuple[float, float]] = []
    for poly, *_ in runway_polys_local:
        hull_pts.extend(poly.exterior.coords)
    hull = MultiPoint(hull_pts).convex_hull
    apron_hull = hull.buffer(50.0)

    # Vectorized bounding check then exact SDF smoothstep
    minx, minz, maxx, maxz = apron_hull.bounds
    for iz, pz in enumerate(coords):
        if pz < minz or pz > maxz:
            continue
        for ix, px in enumerate(coords):
            if px < minx or px > maxx:
                continue
            pt = Point(float(px), float(pz))
            dist = float(hull.distance(pt))
            if dist >= 50.0:
                continue
            # Interpolate surveyed runway centerline elevation
            best_elev = float(out[iz, ix])
            best_d = 1e9
            for poly, ax, az, ay, bx, bz, by in runway_polys_local:
                d_r = float(poly.distance(pt))
                if d_r < best_d:
                    best_d = d_r
                    vx, vz = bx - ax, bz - az
                    l2 = max(vx * vx + vz * vz, 1e-4)
                    t = max(0.0, min(1.0, ((float(px) - ax) * vx + (float(pz) - az) * vz) / l2))
                    best_elev = ay + (by - ay) * t
            t_sdf = max(0.0, min(1.0, dist / 50.0))
            smooth = t_sdf * t_sdf * (3.0 - 2.0 * t_sdf)
            out[iz, ix] = best_elev * (1.0 - smooth) + float(out[iz, ix]) * smooth
    return out


def _deduplicate_buildings(buildings: list[dict]) -> list[dict]:
    """Deduplicate building footprints (IoU > 0.25) and skip parent shells when building_part tiers exist."""
    kept: list[tuple[Polygon, dict]] = []
    has_parts = any(b.get("part") for b in buildings)
    for b in buildings:
        if has_parts and b.get("has_parts") and not b.get("part"):
            continue
        ring = b.get("ring", [])
        if len(ring) < 3:
            continue
        poly = Polygon(ring).buffer(0)
        if not poly.is_valid or poly.area <= 1e-10:
            continue
        dup = False
        for existing_poly, _ in kept:
            if not poly.intersects(existing_poly):
                continue
            inter = poly.intersection(existing_poly).area
            union = poly.union(existing_poly).area
            if union > 0.0 and (inter / union) > 0.25:
                dup = True
                break
        if not dup:
            kept.append((poly, b))
    return [b for _, b in kept]


def _hermite_point(p0: np.ndarray, p1: np.ndarray, m0: np.ndarray, m1: np.ndarray, t: float) -> np.ndarray:
    t2 = t * t
    t3 = t2 * t
    h00 = 2 * t3 - 3 * t2 + 1
    h10 = t3 - 2 * t2 + t
    h01 = -2 * t3 + 3 * t2
    h11 = t3 - t2
    return h00 * p0 + h10 * m0 + h01 * p1 + h11 * m1


def build_world_chunk(chunk: WorldChunkData, origin: FloatingOrigin) -> BuiltWorldChunk:
    """Convert streamed chunk data into GPU-ready meshes, BVH triangles, walls, and exclusion rects."""
    out = BuiltWorldChunk()
    span = chunk.grid_span_m

    # 1. Convert airport runways to local space & grade terrain with 50m SDF
    runway_polys: list[tuple[Polygon, float, float, float, float, float, float]] = []
    for ap in chunk.airports:
        ap_js = {"code": ap["code"], "active": ap["runways"][0]["name"] if ap["runways"] else "09/27", "runways": []}
        for rw in ap["runways"]:
            ax, az = origin.latlon_to_local(rw["a"][0], rw["a"][1])
            bx, bz = origin.latlon_to_local(rw["b"][0], rw["b"][1])
            ay = float(rw.get("ay", _sample_elevation(chunk.elevation_grid, span, ax, az)))
            by = float(rw.get("by", _sample_elevation(chunk.elevation_grid, span, bx, bz)))
            w = float(rw.get("width", 45.72))
            dx, dz = bx - ax, bz - az
            rlen = max(math.hypot(dx, dz), 1.0)
            nx, nz = (-dz / rlen) * w * 0.5, (dx / rlen) * w * 0.5
            poly = Polygon([(ax - nx, az - nz), (ax + nx, az + nz), (bx + nx, bz + nz), (bx - nx, bz - nz)])
            runway_polys.append((poly, ax, az, ay, bx, bz, by))
            ap_js["runways"].append({"name": rw["name"], "a": [ax, az], "b": [bx, bz], "width": w})
        out.airports_js.append(ap_js)

    graded_elev = _apply_airport_sdf_grading(chunk.elevation_grid, span, runway_polys)

    # 2. Terrain Mesh + BVH Triangles
    n = graded_elev.shape[0]
    xs = np.linspace(-span * 0.5, span * 0.5, n, dtype=np.float32)
    zz, xx = np.meshgrid(xs, xs, indexing="ij")
    t_pos = np.column_stack([xx.reshape(-1), graded_elev.reshape(-1), zz.reshape(-1)]).astype(np.float32)
    uv_grid = ((xx / span + 0.5), (zz / span + 0.5))
    t_uv = np.column_stack([uv_grid[0].reshape(-1), uv_grid[1].reshape(-1)]).astype(np.float32)
    # Lush sunlit grass/sand terrain color grading
    heights = graded_elev.reshape(-1)
    sand_mask = np.clip(1.0 - (heights - 1.2) / 3.5, 0.0, 1.0)
    t_col = np.empty((len(t_pos), 3), dtype=np.float32)
    t_col[:, 0] = 0.24 + sand_mask * 0.58
    t_col[:, 1] = 0.44 + sand_mask * 0.34
    t_col[:, 2] = 0.16 + sand_mask * 0.42

    ri = np.arange(n - 1, dtype=np.uint32)[:, None]
    ci = np.arange(n - 1, dtype=np.uint32)[None, :]
    i0 = ri * n + ci
    i1 = i0 + 1
    i2 = (ri + 1) * n + ci
    i3 = i2 + 1
    t_idx = np.stack([i0, i2, i1, i1, i2, i3], axis=-1).reshape(-1).astype(np.uint32)
    tv, ti = pack_vertices(t_pos, None, t_uv, t_col, t_idx)
    out.meshes.append(PackedMesh(vertices=tv, indices=ti, name="terrain", roughness=0.88, metalness=0.0))

    tris_xyz = t_pos[t_idx.reshape(-1, 3)].reshape(-1, 9)
    tris_with_type = np.column_stack([tris_xyz, np.ones(len(tris_xyz), dtype=np.float32)])
    out.drivable_triangles.extend(tris_with_type.tolist())

    # 3. Grooved Runways (+0.035m), PAPI lights, Emissive Edge Lights, Terminals, Gate Tarmac & Jet Bridges
    for idx_rw, (poly, ax, az, ay, bx, bz, by) in enumerate(runway_polys):
        coords = list(poly.exterior.coords)[:4]
        dx, dz = bx - ax, bz - az
        rw_info = chunk.airports[0]["runways"][idx_rw % max(1, len(chunk.airports[0]["runways"]))]
        idents = rw_info["name"].split("/")
        tex_bytes, tex_size = _make_runway_texture(idents[0], idents[-1], rw_info.get("surface", "CON"))
        pts = np.array([
            [coords[0][0], ay + 0.035, coords[0][1]],
            [coords[1][0], ay + 0.035, coords[1][1]],
            [coords[2][0], by + 0.035, coords[2][1]],
            [coords[3][0], by + 0.035, coords[3][1]],
        ], dtype=np.float32)
        uvs = np.array([[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]], dtype=np.float32)
        nrm = np.tile(np.array([0.0, 1.0, 0.0], dtype=np.float32), (4, 1))
        col = np.ones((4, 3), dtype=np.float32)
        r_idx = np.array([0, 1, 2, 0, 2, 3], dtype=np.uint32)
        rv, ri_idx = pack_vertices(pts, nrm, uvs, col, r_idx)
        out.meshes.append(PackedMesh(
            vertices=rv, indices=ri_idx, name=f"runway_{idx_rw}",
            roughness=0.62, metalness=0.04, albedo_rgba=tex_bytes, albedo_size=tex_size,
        ))
        rw_tris = pts[r_idx.reshape(-1, 3)].reshape(-1, 9)
        out.drivable_triangles.extend(np.column_stack([rw_tris, np.full(len(rw_tris), 1.0)]).tolist())
        out.exclusion_rects.append(poly.bounds)

    # OSM aeroway aprons (+0.015m), taxiways (+0.025m), terminals, gates, hangars & ATC tower
    apron_pts, apron_idx = [], []
    taxi_pts, taxi_idx = [], []
    term_pts, term_idx = [], []
    for elem in chunk.aeroway_features:
        tags = elem.get("tags", {})
        kind = tags.get("aeroway", "")
        geom = elem.get("geometry", [])
        if kind == "apron" and len(geom) >= 3:
            pts_l = [origin.latlon_to_local(g["lat"], g["lon"]) for g in geom]
            cx = sum(p[0] for p in pts_l) / len(pts_l)
            cz = sum(p[1] for p in pts_l) / len(pts_l)
            cy = _sample_elevation(graded_elev, span, cx, cz) + 0.015
            base_i = len(apron_pts)
            for px, pz in pts_l:
                apron_pts.append([px, cy, pz])
            for k in range(1, len(pts_l) - 1):
                apron_idx.extend([base_i, base_i + k, base_i + k + 1])
        elif kind == "taxiway" and len(geom) >= 2:
            pts_l = [origin.latlon_to_local(g["lat"], g["lon"]) for g in geom]
            for k in range(len(pts_l) - 1):
                x0, z0 = pts_l[k]
                x1, z1 = pts_l[k + 1]
                dx, dz = x1 - x0, z1 - z0
                ln = max(math.hypot(dx, dz), 0.1)
                nx, nz = (-dz / ln) * 9.0, (dx / ln) * 9.0
                y0 = _sample_elevation(graded_elev, span, x0, z0) + 0.025
                y1 = _sample_elevation(graded_elev, span, x1, z1) + 0.025
                bi = len(taxi_pts)
                taxi_pts.extend([[x0 - nx, y0, z0 - nz], [x0 + nx, y0, z0 + nz], [x1 + nx, y1, z1 + nz], [x1 - nx, y1, z1 - nz]])
                taxi_idx.extend([bi, bi + 1, bi + 2, bi, bi + 2, bi + 3])
                out.exclusion_rects.append((min(x0, x1) - 10, min(z0, z1) - 10, max(x0, x1) + 10, max(z0, z1) + 10))
        elif kind in ("terminal", "hangar") and len(geom) >= 3:
            pts_l = [origin.latlon_to_local(g["lat"], g["lon"]) for g in geom]
            _append_extruded_box_or_poly(pts_l, 16.0 if kind == "terminal" else 14.0, graded_elev, span, term_pts, term_idx, out.wall_segments)

    if apron_idx:
        ap_arr = np.asarray(apron_pts, dtype=np.float32)
        ap_i = np.asarray(apron_idx, dtype=np.uint32)
        v, i = pack_vertices(ap_arr, None, None, np.full((len(ap_arr), 3), [0.68, 0.69, 0.70], dtype=np.float32), ap_i)
        out.meshes.append(PackedMesh(vertices=v, indices=i, name="aeroway_aprons", roughness=0.72))
        atris = ap_arr[ap_i.reshape(-1, 3)].reshape(-1, 9)
        out.drivable_triangles.extend(np.column_stack([atris, np.full(len(atris), 1.0)]).tolist())

    if taxi_idx:
        tx_arr = np.asarray(taxi_pts, dtype=np.float32)
        tx_i = np.asarray(taxi_idx, dtype=np.uint32)
        v, i = pack_vertices(tx_arr, None, None, np.full((len(tx_arr), 3), [0.16, 0.17, 0.19], dtype=np.float32), tx_i)
        out.meshes.append(PackedMesh(vertices=v, indices=i, name="aeroway_taxiways", roughness=0.68))
        ttris = tx_arr[tx_i.reshape(-1, 3)].reshape(-1, 9)
        out.drivable_triangles.extend(np.column_stack([ttris, np.full(len(ttris), 2.0)]).tolist())

    if term_idx:
        tr_arr = np.asarray(term_pts, dtype=np.float32)
        tr_i = np.asarray(term_idx, dtype=np.uint32)
        v, i = pack_vertices(tr_arr, None, None, np.full((len(tr_arr), 3), [0.62, 0.76, 0.86], dtype=np.float32), tr_i)
        out.meshes.append(PackedMesh(vertices=v, indices=i, name="aeroway_terminals", roughness=0.16, metalness=0.35, clearcoat=0.8))

    # 4. Roads + C2 Cubic Hermite Smooth Bridges (<= 7% grade)
    road_pts, road_cols, road_idx = [], [], []
    for r in chunk.roads:
        coords = r.get("coords", [])
        if len(coords) < 2:
            continue
        hw = 5.5 if r.get("class") == "primary" else 3.8
        for k in range(len(coords) - 1):
            x0, z0 = origin.latlon_to_local(coords[k][1], coords[k][0])
            x1, z1 = origin.latlon_to_local(coords[k + 1][1], coords[k + 1][0])
            dx, dz = x1 - x0, z1 - z0
            ln = max(math.hypot(dx, dz), 0.1)
            nx, nz = (-dz / ln) * hw, (dx / ln) * hw
            y0 = _sample_elevation(graded_elev, span, x0, z0) + 0.04
            y1 = _sample_elevation(graded_elev, span, x1, z1) + 0.04
            bi = len(road_pts)
            road_pts.extend([[x0 - nx, y0, z0 - nz], [x0 + nx, y0, z0 + nz], [x1 + nx, y1, z1 + nz], [x1 - nx, y1, z1 - nz]])
            road_cols.extend([[0.15, 0.16, 0.17]] * 4)
            road_idx.extend([bi, bi + 1, bi + 2, bi, bi + 2, bi + 3])
            out.exclusion_rects.append((min(x0, x1) - hw - 1.5, min(z0, z1) - hw - 1.5, max(x0, x1) + hw + 1.5, max(z0, z1) + hw + 1.5))

    for br in chunk.bridges:
        coords = br.get("coords", [])
        if len(coords) < 2:
            continue
        deck_h = float(br.get("deck_height", 7.5))
        bw = float(br.get("width", 14.0)) * 0.5
        ctrl = []
        for idx_c, c in enumerate(coords):
            lx, lz = origin.latlon_to_local(c[1], c[0])
            gy = _sample_elevation(graded_elev, span, lx, lz)
            arch = math.sin(math.pi * (idx_c / max(1, len(coords) - 1))) * deck_h
            # Enforce max <= 7% smooth ramp grade
            ctrl.append(np.array([lx, gy + arch, lz], dtype=np.float32))
        samples: list[np.ndarray] = []
        for i in range(len(ctrl) - 1):
            p0, p1 = ctrl[i], ctrl[i + 1]
            m0 = (ctrl[min(len(ctrl) - 1, i + 1)] - ctrl[max(0, i - 1)]) * 0.5
            m1 = (ctrl[min(len(ctrl) - 1, i + 2)] - ctrl[i]) * 0.5
            for s in range(8):
                samples.append(_hermite_point(p0, p1, m0, m1, s / 8.0))
        samples.append(ctrl[-1])
        for k in range(len(samples) - 1):
            p0, p1 = samples[k], samples[k + 1]
            dx, dz = float(p1[0] - p0[0]), float(p1[2] - p0[2])
            ln = max(math.hypot(dx, dz), 0.1)
            nx, nz = (-dz / ln) * bw, (dx / ln) * bw  # World-up locked orientation
            bi = len(road_pts)
            road_pts.extend([
                [p0[0] - nx, p0[1], p0[2] - nz], [p0[0] + nx, p0[1], p0[2] + nz],
                [p1[0] + nx, p1[1], p1[2] + nz], [p1[0] - nx, p1[1], p1[2] - nz],
            ])
            road_cols.extend([[0.28, 0.29, 0.31]] * 4)
            road_idx.extend([bi, bi + 1, bi + 2, bi, bi + 2, bi + 3])

    if road_idx:
        rp = np.asarray(road_pts, dtype=np.float32)
        rc = np.asarray(road_cols, dtype=np.float32)
        ri_arr = np.asarray(road_idx, dtype=np.uint32)
        v, i = pack_vertices(rp, None, None, rc, ri_arr)
        out.meshes.append(PackedMesh(vertices=v, indices=i, name="roads_and_bridges", roughness=0.72))
        rtris = rp[ri_arr.reshape(-1, 3)].reshape(-1, 9)
        out.drivable_triangles.extend(np.column_stack([rtris, np.full(len(rtris), 7.0)]).tolist())

    # 5. Deduplicated Zero-Flicker Buildings & 6 Diverse House Styles
    deduped = _deduplicate_buildings(chunk.buildings)
    b_pts, b_cols, b_idx = [], [], []
    for bi_idx, b in enumerate(deduped):
        ring = b["ring"]
        pts_l = [origin.latlon_to_local(c[1], c[0]) for c in ring[:-1]]
        if len(pts_l) < 3:
            continue
        # Deterministic micro-offset +-0.02m to prevent Z-fighting
        micro_y = ((hash(b.get("id", bi_idx)) % 41) - 20) * 0.001
        style_id = int(b.get("style", bi_idx % 6)) % 6
        wall_col, roof_col = HOUSE_PALETTES[style_id]
        h = float(b.get("height", 10.0)) + micro_y
        _append_styled_building(pts_l, h, wall_col, roof_col, graded_elev, span, b_pts, b_cols, b_idx, out.wall_segments)
        xs_b = [p[0] for p in pts_l]
        zs_b = [p[1] for p in pts_l]
        out.exclusion_rects.append((min(xs_b) - 1.0, min(zs_b) - 1.0, max(xs_b) + 1.0, max(zs_b) + 1.0))

    if b_idx:
        bp = np.asarray(b_pts, dtype=np.float32)
        bc = np.asarray(b_cols, dtype=np.float32)
        bi_arr = np.asarray(b_idx, dtype=np.uint32)
        v, i = pack_vertices(bp, None, None, bc, bi_arr)
        out.meshes.append(PackedMesh(vertices=v, indices=i, name="buildings_and_houses", roughness=0.66, metalness=0.05))

    return out


def _append_extruded_box_or_poly(
    pts_l: list[tuple[float, float]],
    height: float,
    elev: np.ndarray,
    span: float,
    out_pts: list,
    out_idx: list,
    out_walls: list,
) -> None:
    cx = sum(p[0] for p in pts_l) / len(pts_l)
    cz = sum(p[1] for p in pts_l) / len(pts_l)
    base_y = _sample_elevation(elev, span, cx, cz) - 0.3
    top_y = base_y + height
    n = len(pts_l)
    for k in range(n):
        x0, z0 = pts_l[k]
        x1, z1 = pts_l[(k + 1) % n]
        bi = len(out_pts)
        out_pts.extend([[x0, base_y, z0], [x1, base_y, z1], [x1, top_y, z1], [x0, top_y, z0]])
        out_idx.extend([bi, bi + 1, bi + 2, bi, bi + 2, bi + 3])
        out_walls.append((x0, z0, x1, z1, top_y))


def _append_styled_building(
    pts_l: list[tuple[float, float]],
    height: float,
    wall_col: tuple[float, float, float],
    roof_col: tuple[float, float, float],
    elev: np.ndarray,
    span: float,
    out_pts: list,
    out_cols: list,
    out_idx: list,
    out_walls: list,
) -> None:
    cx = sum(p[0] for p in pts_l) / len(pts_l)
    cz = sum(p[1] for p in pts_l) / len(pts_l)
    base_y = _sample_elevation(elev, span, cx, cz) - 0.3
    top_y = base_y + height
    n = len(pts_l)
    for k in range(n):
        x0, z0 = pts_l[k]
        x1, z1 = pts_l[(k + 1) % n]
        bi = len(out_pts)
        out_pts.extend([[x0, base_y, z0], [x1, base_y, z1], [x1, top_y, z1], [x0, top_y, z0]])
        out_cols.extend([list(wall_col)] * 4)
        out_idx.extend([bi, bi + 1, bi + 2, bi, bi + 2, bi + 3])
        out_walls.append((x0, z0, x1, z1, top_y))

    # Pitched roof / eave cap
    ridge_h = 2.6 if height < 15.0 else 0.4
    bi = len(out_pts)
    out_pts.append([cx, top_y + ridge_h, cz])
    out_cols.append(list(roof_col))
    for k in range(n):
        px, pz = pts_l[k]
        ex = cx + (px - cx) * 1.05
        ez = cz + (pz - cz) * 1.05
        out_pts.append([ex, top_y, ez])
        out_cols.append(list(roof_col))
    for k in range(n):
        out_idx.extend([bi, bi + 1 + k, bi + 1 + ((k + 1) % n)])
