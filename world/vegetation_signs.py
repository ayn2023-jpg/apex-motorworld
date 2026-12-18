"""Vegetation Exclusion Mask, multi-species trees, and non-solid 3D traffic/highway/storefront signs."""

import math

import numpy as np
from shapely import contains_xy, points
from shapely.geometry import LineString
from shapely.strtree import STRtree


def build_exclusion_mask(size, buildings, roads, water, extra_exclude=(), res=128):
    """Rasterize roads, buildings, water, and runways/aprons into a [0,1] exclusion mask."""
    mask = np.zeros((res, res), dtype=np.float32)
    exclude = [p.buffer(1.2) for p in buildings]
    exclude.extend(w.buffer(0.8) for w in water)
    exclude.extend(p.buffer(1.5) for p in extra_exclude)
    exclude.extend(LineString(path).buffer(width * 0.5 + 1.5) for path, width, *_ in roads)
    if not exclude:
        return mask
    coords = np.linspace(0, size, res, endpoint=False) + (size / res) * 0.5
    gx, gz = np.meshgrid(coords, coords)
    pts = np.column_stack((gx.ravel(), gz.ravel()))
    hits = STRtree(exclude).query(points(pts), predicate="intersects")[0]
    if len(hits):
        mask.ravel()[hits] = 1.0
    return mask


def generate_grass_blades(tile, size, exclusion_mask, height, lawns=(), count=3600):
    """Generate GrassBlade buffer rows (8 float32 = 32 bytes) filtered by exclusion mask."""
    rng = np.random.default_rng((tile[0] + 13) * 49999 + tile[1])
    grid_n = int(math.sqrt(count))
    step = (size - 2.0) / max(grid_n, 1)
    xs = 1.0 + (np.arange(grid_n) + 0.5) * step
    gx, gz = np.meshgrid(xs, xs)
    pts_x = gx.ravel() + rng.uniform(-0.42 * step, 0.42 * step, grid_n * grid_n)
    pts_z = gz.ravel() + rng.uniform(-0.42 * step, 0.42 * step, grid_n * grid_n)
    pts_x = np.clip(pts_x, 0.5, size - 0.5)
    pts_z = np.clip(pts_z, 0.5, size - 0.5)

    res = exclusion_mask.shape[0]
    ix = np.clip((pts_x / size * res).astype(np.int32), 0, res - 1)
    iz = np.clip((pts_z / size * res).astype(np.int32), 0, res - 1)
    keep = exclusion_mask[iz, ix] < 0.35
    pts_x = pts_x[keep]
    pts_z = pts_z[keep]
    if len(pts_x) == 0:
        return np.zeros((0, 8), dtype=np.float32)

    ys = np.array([height(float(x), float(z)) for x, z in zip(pts_x, pts_z)], dtype=np.float32)
    keep_above = ys > 0.35
    pts_x, pts_z, ys = pts_x[keep_above], pts_z[keep_above], ys[keep_above]
    if len(pts_x) == 0:
        return np.zeros((0, 8), dtype=np.float32)

    n = len(pts_x)
    blades = np.empty((n, 8), dtype=np.float32)
    blades[:, 0] = pts_x
    blades[:, 1] = pts_z
    blades[:, 2] = ys
    blades[:, 3] = rng.uniform(0.75, 1.38, n).astype(np.float32)
    blades[:, 4] = rng.uniform(0.0, math.tau, n).astype(np.float32)
    blades[:, 5] = rng.uniform(0.15, 0.95, n).astype(np.float32)
    blades[:, 6] = 1.0
    lawn_flags = np.zeros(n, dtype=np.float32)
    if lawns:
        tree = STRtree(list(lawns))
        lawn_hits = tree.query(points(np.column_stack((pts_x, pts_z))), predicate="intersects")[0]
        if len(lawn_hits):
            lawn_flags[lawn_hits] = 1.0
    blades[:, 7] = lawn_flags
    return blades


def tree_meshes(tile, size, latitude, land, buildings, roads, height, triangle):
    if not land:
        return
    rng = np.random.default_rng((tile[0] + 1) * 65537 + tile[1])
    candidates = rng.uniform(0, size, (980, 2))
    cover = np.zeros(len(candidates), dtype=bool)
    for polygon in land:
        cover |= contains_xy(polygon, candidates[:, 0], candidates[:, 1])
    candidates = candidates[cover]
    if not len(candidates):
        return
    exclude = [p.buffer(2.) for p in buildings]
    exclude.extend(LineString(path).buffer(width * .5 + 2.6) for path, width, *_ in roads)
    if exclude:
        blocked = STRtree(exclude).query(points(candidates), predicate="intersects")[0]
        candidates = candidates[~np.isin(np.arange(len(candidates)), blocked)]
    for x, z in candidates[:260]:
        y = height(x, z)
        chance = rng.random()
        if latitude < 29. and chance < .44:
            tree_type = "palm"
        elif chance < .25:
            tree_type = "pine"
        else:
            tree_type = "broadleaf"
        h = rng.uniform(5, 12)
        tint = (.08 + rng.uniform(0, .04), .28 + rng.uniform(0, .14), .08)
        base = (x, y, z)
        for nx, nz in ((1, 0), (0, 1)):
            side = (nx * .13, 0, nz * .13)
            a = (base[0] - side[0], base[1], base[2] - side[2])
            b = (base[0] + side[0], base[1], base[2] + side[2])
            c = (b[0], y + h * .78, b[2])
            d = (a[0], y + h * .78, a[2])
            triangle("trunks", (a, b, c, a, c, d), (.23, .15, .084))
        if tree_type == "palm":
            crown = np.array((x, y + h * .82, z))
            for i in range(7):
                a = math.tau * i / 7
                direction = np.array((math.cos(a), 0, math.sin(a)))
                cross = np.array((direction[2], 0, -direction[0])) * h * .08
                middle = crown + direction * h * .16 + (0, h * .115, 0)
                end = crown + direction * h * .32 + (0, -h * .04, 0)
                triangle("foliage", (crown, middle - cross, end, crown, end, middle + cross), tint)
            continue
        count = 3 if tree_type == "pine" else 2
        for j in range(count):
            radius = h * (.24 - .043 * j)
            cy = y + h * (.40 + j * .17)
            apex = (x, cy + h * (.36 if tree_type == "pine" else .28), z)
            for i in range(7):
                a, b = (math.tau * k / 7 for k in (i, i + 1))
                p = (x + math.cos(a) * radius, cy, z + math.sin(a) * radius)
                q = (x + math.cos(b) * radius, cy, z + math.sin(b) * radius)
                triangle("foliage", (p, apex, q), tint)
                if tree_type == "broadleaf":
                    triangle("foliage", (p, q, (x, cy - .13 * h, z)), tint)


def sign_meshes(tile, size, roads, height, triangle):
    """Spawn non-solid roadside traffic signs and overhead highway gantries along mapped roads."""
    if not roads:
        return
    rng = np.random.default_rng((tile[0] + 7) * 31337 + tile[1])
    placed = 0
    for path, width, speed, major, bridge, _ in roads:
        if bridge or len(path) < 2 or placed >= 36:
            continue
        idx = len(path) // 2
        a, b = path[idx - 1], path[idx]
        dx, dz = b[0] - a[0], b[1] - a[1]
        seg = math.hypot(dx, dz)
        if seg < 2.0:
            continue
        nx, nz = dz / seg, -dx / seg
        px, pz = a[0] + nx * (width * 0.5 + 1.1), a[1] + nz * (width * 0.5 + 1.1)
        if not (2 < px < size - 2 and 2 < pz < size - 2):
            continue
        y = height(px, pz)
        if speed > 22.0:
            # Overhead highway gantry sign
            lx, lz = a[0] - nx * (width * 0.5 + 1.2), a[1] - nz * (width * 0.5 + 1.2)
            ly = height(lx, lz)
            top_y = max(y, ly) + 5.8
            for sx, sz, sy in ((px, pz, y), (lx, lz, ly)):
                triangle("signs", ((sx - .12, sy, sz), (sx + .12, sy, sz), (sx + .12, top_y, sz),
                                   (sx - .12, sy, sz), (sx + .12, top_y, sz), (sx - .12, top_y, sz)), (.52, .55, .58))
            triangle("signs", ((px, top_y - 1.3, pz), (lx, top_y - 1.3, lz), (lx, top_y + .2, lz),
                               (px, top_y - 1.3, pz), (lx, top_y + .2, lz), (px, top_y + .2, pz)), (.06, .42, .22))
        else:
            # Roadside speed-limit / stop / directional sign
            triangle("signs", ((px - .05, y, pz), (px + .05, y, pz), (px + .05, y + 2.5, pz),
                               (px - .05, y, pz), (px + .05, y + 2.5, pz), (px - .05, y + 2.5, pz)), (.60, .62, .65))
            col = (.82, .12, .10) if rng.random() < 0.35 else (.94, .95, .96)
            sx, sz = nx * .38, nz * .38
            triangle("signs", ((px - sx, y + 2.1, pz - sz), (px + sx, y + 2.1, pz + sz), (px + sx, y + 2.85, pz + sz),
                               (px - sx, y + 2.1, pz - sz), (px + sx, y + 2.85, pz + sz), (px - sx, y + 2.85, pz - sz)), col)
        placed += 1
