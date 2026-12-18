"""Mesh terrain, 50m SDF graded airports, procedural runway markings, 6 house styles, and smooth C2 bridges."""

from dataclasses import dataclass
from functools import lru_cache
from io import BytesIO
import math

import numpy as np
from PIL import Image, ImageDraw
from shapely import constrained_delaunay_triangles
from shapely.geometry import LineString, MultiPoint, Polygon, box, shape
from shapely.ops import split

from engine.mesh import Material, part
from engine.paths import ASSETS
from engine.physics_bvh import SurfaceBVH
from world.data_streamer import N, load_ourairports_catalog
from world.traffic import create_lanes
from world.vegetation_signs import build_exclusion_mask, generate_grass_blades, sign_meshes, tree_meshes


@dataclass
class Chunk:
    origin: np.ndarray
    parts: list
    surface: SurfaceBVH
    walls: list
    size: float
    lanes: list
    signals: list
    grass_blades: np.ndarray | None = None
    exclusion_mask: np.ndarray | None = None


def local_airports(projection):
    data = load_ourairports_catalog()
    result = []
    for code, fields in data.items():
        terminal = projection.local(*fields["terminal"])
        if math.hypot(*terminal) > 170000:
            continue
        runways = []
        pts = [terminal]
        for r in fields["runways"]:
            a = projection.local(*r["a"])
            b = projection.local(*r["b"])
            pts.extend((a, b))
            le_id = r.get("le_ident") or r["name"].split("/")[0]
            he_id = r.get("he_ident") or (r["name"].split("/")[1] if "/" in r["name"] else le_id)
            runways.append({**r, "a": a, "b": b, "le_ident": le_id, "he_ident": he_id})
        hull = MultiPoint(pts).convex_hull.buffer(42.0)
        result.append({
            "code": code,
            "name": code,
            "terminal": terminal,
            "runways": runways,
            "active": runways[0]["name"] if runways else "",
            "hull": hull,
        })
    return result


@lru_cache(maxsize=1)
def terrain_material():
    grass_path = ASSETS / "grass-color.webp"
    if grass_path.is_file():
        return Material(albedo=grass_path.read_bytes(), roughness=.92)
    return Material(color=(.34, .56, .28, 1.), roughness=.92)


@lru_cache(maxsize=4)
def road_material():
    photos = ASSETS / "gt-materials"
    col_p = photos / "asphalt-color.jpg"
    norm_p = photos / "asphalt-normal.jpg"
    if col_p.is_file() and norm_p.is_file():
        return Material(color=(.68, .70, .72, 1.), roughness=.86,
                        albedo=col_p.read_bytes(), normal=norm_p.read_bytes())
    return Material(color=(.22, .24, .27, 1.), roughness=.86)


@lru_cache(maxsize=16)
def runway_texture(le_ident, he_ident, concrete):
    """Generate crisp procedural runway texture with piano keys, heading numbers, and centerline."""
    w, h = 256, 1024
    base = (98, 98, 95, 255) if concrete else (32, 34, 38, 255)
    img = Image.new("RGBA", (w, h), base)
    draw = ImageDraw.Draw(img)
    white = (242, 244, 240, 255)
    # Side edge stripes
    draw.rectangle((8, 12, 14, h - 12), fill=white)
    draw.rectangle((w - 14, 12, w - 8, h - 12), fill=white)
    # Threshold piano keys at both ends
    for y0 in (18, h - 66):
        for i in range(6):
            x0 = 24 + i * 36
            draw.rectangle((x0, y0, x0 + 20, y0 + 48), fill=white)
    # Touchdown zone bars
    for y0 in (130, 185, h - 165, h - 220):
        draw.rectangle((42, y0, 74, y0 + 28), fill=white)
        draw.rectangle((w - 74, y0, w - 42, y0 + 28), fill=white)
    # Runway heading numbers
    draw.text((w // 2 - 14, 82), le_ident[:4], fill=white)
    draw.text((w // 2 - 14, h - 102), he_ident[:4], fill=white)
    # Centerline dashes
    for y0 in range(130, h - 130, 48):
        draw.rectangle((w // 2 - 4, y0, w // 2 + 4, y0 + 26), fill=white)
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _iou(poly_a, poly_b):
    inter = poly_a.intersection(poly_b).area
    if inter <= 0:
        return 0.0
    union = poly_a.union(poly_b).area
    return inter / max(union, 1e-6)


def make_chunk(projection, key, dem, layers, airports, extra_features=None):
    ox, oz = projection.to_local(key[0] / N, key[1] / N)
    size = projection.scale / N
    origin = np.array((ox, 0., oz), dtype=np.float64)
    batches = {}
    triangles = []
    kinds = []
    walls = []
    mapped_roads = []
    border = box(0, 0, size, size)

    def raw(x, z):
        col = np.clip(x / size * dem.shape[1] - .5, 0, dem.shape[1] - 1)
        row = np.clip(z / size * dem.shape[0] - .5, 0, dem.shape[0] - 1)
        a, b = int(col), int(row)
        c, d = min(a + 1, dem.shape[1] - 1), min(b + 1, dem.shape[0] - 1)
        u, v = col - a, row - b
        return float((1 - v) * ((1 - u) * dem[b, a] + u * dem[b, c]) + v * ((1 - u) * dem[d, a] + u * dem[d, c]))

    runways = []
    chunk_airports = []
    for airport in airports:
        has_local = False
        hull_local = None
        for runway in airport["runways"]:
            a = np.array(runway["a"]) - [ox, oz]
            b = np.array(runway["b"]) - [ox, oz]
            if np.any(np.maximum(a, b) < -180) or np.any(np.minimum(a, b) > size + 180):
                continue
            delta = b - a
            length = np.linalg.norm(delta)
            if length < 20:
                continue
            has_local = True
            axis = delta / length
            half = max(6., runway["width"] * .5)
            ya = runway.get("ay")
            yb = runway.get("by")
            if ya is None:
                ya = raw(*a)
            if yb is None:
                yb = raw(*b)
            runways.append((a, length, axis, half, ya, yb, runway))
        if has_local:
            from shapely.affinity import translate
            hull_local = translate(airport["hull"], xoff=-ox, yoff=-oz)
            chunk_airports.append((airport, hull_local))

    def height(x, z):
        y = raw(x, z)
        best = 0.
        for a, length, axis, half, ya, yb, _ in runways:
            dx, dz = x - a[0], z - a[1]
            along = dx * axis[0] + dz * axis[1]
            across = abs(dx * axis[1] - dz * axis[0])
            # 50m SDF smoothstep apron flattening around runway + hull
            dist = math.hypot(max(0., -along, along - length), max(0., across - half))
            if dist >= 50.:
                continue
            t = 1. - dist / 50.
            weight = t * t * (3. - 2. * t)
            if weight <= best:
                continue
            target_y = ya + (yb - ya) * float(np.clip(along / length, 0., 1.))
            y = raw(x, z) * (1. - weight) + target_y * weight
            best = weight
        return y

    def batch(bkey, points, color, kind=None, uvs=None):
        if len(points) == 0:
            return
        rows = batches.setdefault(bkey, ([], [], []))
        rows[0].extend(points)
        rows[1].extend([color] * len(points))
        if uvs is not None:
            rows[2].extend(uvs)
        else:
            rows[2].extend([(p[0] * .18, p[2] * .18) for p in points])
        if kind is not None:
            triangles.extend(np.asarray(points, dtype=np.float64).reshape(-1, 3, 3) + origin)
            kinds.extend([kind] * (len(points) // 3))

    def quad(bkey, a, b, c, d, color, kind=None, uvs=None):
        q_uv = [uvs[0], uvs[1], uvs[2], uvs[0], uvs[2], uvs[3]] if uvs else None
        batch(bkey, [a, b, c, a, c, d], color, kind, q_uv)

    def mesh_polygon(poly):
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty:
            return []
        return [list(tri.exterior.coords)[:3] for tri in constrained_delaunay_triangles(poly).geoms
                if tri.area > 1e-7]

    def feature_polygons(layer):
        data = layers.get(layer, {})
        extent = data.get("extent", 4096)
        for feature in data.get("features", []):
            geometry = feature.get("geometry") or {}
            if geometry.get("type") not in {"Polygon", "MultiPolygon"}:
                continue
            from shapely.affinity import scale
            g = scale(shape(geometry), xfact=size / extent, yfact=size / extent, origin=(0, 0))
            if not g.is_valid:
                g = g.buffer(0)
            g = g.intersection(border)
            for poly in ([g] if g.geom_type == "Polygon" else getattr(g, "geoms", [])):
                if poly.geom_type == "Polygon" and poly.area > 2:
                    yield poly, feature.get("properties", {})

    res = 89
    xs = np.linspace(0, size, res)
    field = np.asarray([(x, height(x, z) - 0.05, z) for z in xs for x in xs])
    terrain = []
    for i in range(res - 1):
        for j in range(res - 1):
            a = i * res + j
            terrain.extend([a, a + res, a + 1, a + 1, a + res, a + res + 1])
    grass_tone = (.40, .58, .33)
    batch("earth", field[terrain], grass_tone, 1)

    water_polys = []
    for poly, _ in feature_polygons("water"):
        water_polys.append(poly)
        shore = list(poly.exterior.coords)
        levels = sorted(raw(x, z) for x, z in shore[::max(1, len(shore) // 30)])
        y = levels[len(levels) // 7] + .04
        # Submerged sandy seabed beneath coastal water for Beer-Lambert refraction
        for tri in mesh_polygon(poly):
            batch("seabed", [(x, y - 2.4, z) for x, z in reversed(tri)], (.76, .69, .54))

    wooded = [poly for poly, props in feature_polygons("landcover")
              if props.get("class") in {"wood", "forest"}]
    wooded.extend(poly for poly, props in feature_polygons("landuse")
                  if props.get("class") in {"park", "cemetery"})

    def strip(a, b, width, raise_, bkey, color, kind=None, y0=None, y1=None, uv_v0=0., uv_v1=1.):
        dx, dz = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dz)
        if length < .025:
            return
        x, z = (a[0] + b[0]) * .5, (a[1] + b[1]) * .5
        if x < 0 or z < 0 or x > size or z > size:
            return
        nx, nz = dz / length * width * .5, -dx / length * width * .5

        def sample(point, s, y):
            u, v = point[0] + s * nx, point[1] + s * nz
            return (u, (height(u, v) if y is None else y) + raise_, v)

        quad(bkey, sample(a, -1, y0), sample(b, -1, y1), sample(b, 1, y1), sample(a, 1, y0),
             color, kind, [(0., uv_v0), (0., uv_v1), (1., uv_v1), (1., uv_v0)])

    road_layer = layers.get("transportation", {})
    extent = road_layer.get("extent", 4096)
    for feature in road_layer.get("features", []):
        prop = feature.get("properties", {})
        cls = prop.get("class", "")
        if cls not in {"motorway", "trunk", "primary", "secondary", "tertiary", "minor", "service", "residential", "unclassified"}:
            continue
        if prop.get("brunnel") == "tunnel":
            continue
        geo = feature["geometry"]
        for line in ([geo["coordinates"]] if geo["type"] == "LineString" else
                     geo["coordinates"] if geo["type"] == "MultiLineString" else []):
            xy = np.asarray(line, dtype=np.float64) * size / extent
            segment = np.linalg.norm(np.diff(xy, axis=0), axis=1)
            travelled = np.insert(np.cumsum(segment), 0, 0)
            long = float(travelled[-1])
            if long < 1:
                continue
            steps = np.linspace(0, long, math.ceil(long / 8) + 1)
            path = np.column_stack([np.interp(steps, travelled, xy[:, i]) for i in range(2)])
            bridge = prop.get("brunnel") == "bridge"
            ends = min(96., long * .5)
            ease = np.clip(np.minimum(steps, long - steps) / max(ends, 1.), 0., 1.)
            # C2 smooth Hermite bridge ramp capped at <= 7% grade
            grade = min(5.45, ends * .07 / 1.875)
            if bridge:
                ramp = ease ** 3 * (10. - 15. * ease + 6. * ease ** 2) * grade
                profile = [height(*p) + float(r) for p, r in zip(path, ramp)]
            else:
                profile = [None] * len(path)
            width = 14 if cls == "motorway" else 10.3 if cls in {"trunk", "primary", "secondary"} else 6.55
            major = cls in {"trunk", "primary", "secondary"}
            speed = 26.8 if cls == "motorway" else 15.6 if major else 10.7
            mapped_roads.append((path, width, speed, major, bridge, profile))
            arc = 0.0
            for j, (a, b) in enumerate(zip(path, path[1:])):
                seg_l = float(np.linalg.norm(b - a))
                ya, yb = profile[j], profile[j + 1]
                strip(a, b, width, .14, "road", (.68, .68, .68), 7 if bridge else 2, ya, yb, arc * 0.1, (arc + seg_l) * 0.1)
                arc += seg_l
                if j % 2 == 0 and cls != "service":
                    strip(a, a + (b - a) * .67, .105, .165, "stripe", (.88, .72, .30), y0=ya,
                          y1=None if ya is None else ya + (yb - ya) * .67)
                if bridge:
                    axis = (b - a) / max(seg_l, 1e-6)
                    rim = axis[[1, 0]] * (1, -1) * width * .49
                    for side in (-1, 1):
                        aa, bb = a + rim * side, b + rim * side
                        quad("stone", (aa[0], ya - .32, aa[1]), (bb[0], yb - .32, bb[1]),
                             (bb[0], yb + .65, bb[1]), (aa[0], ya + .65, aa[1]), (.36, .38, .40))
                if bridge and j % 4 == 0 and ya is not None and ya > height(*a) + 1.8:
                    x, z = a
                    low = height(x, z)
                    if 0 < x < size and 0 < z < size:
                        for dx, dz, ex, ez in [(-.5, -.5, .5, -.5), (.5, -.5, .5, .5), (.5, .5, -.5, .5), (-.5, .5, -.5, -.5)]:
                            quad("stone", (x + dx, low, z + dz), (x + ex, low, z + ez), (x + ex, ya, z + ez), (x + dx, ya, z + dz), (.34, .35, .33))

    runway_parts = []
    for a, length, axis, half, ya, yb, runway in runways:
        is_con = str(runway.get("surface", "")).startswith("CON")
        rw_key = f"runway_{runway['le_ident']}_{runway['he_ident']}_{int(is_con)}"
        rw_pts, rw_cols, rw_uvs = [], [], []
        for d in np.arange(0, length, 14):
            end = min(length, d + 14)
            p0 = a + axis * d
            p1 = a + axis * end
            mid = (p0 + p1) * 0.5
            if not (0 <= mid[0] <= size and 0 <= mid[1] <= size):
                continue
            normal = np.array([axis[1], -axis[0]])
            y0 = ya + (yb - ya) * (d / length) + .14
            y1 = ya + (yb - ya) * (end / length) + .14
            v0, v1 = d / length, end / length
            c00 = (p0[0] - normal[0] * half, y0, p0[1] - normal[1] * half)
            c10 = (p1[0] - normal[0] * half, y1, p1[1] - normal[1] * half)
            c11 = (p1[0] + normal[0] * half, y1, p1[1] + normal[1] * half)
            c01 = (p0[0] + normal[0] * half, y0, p0[1] + normal[1] * half)
            rw_pts.extend([c00, c10, c11, c00, c11, c01])
            rw_cols.extend([(1., 1., 1.)] * 6)
            rw_uvs.extend([(0., v0), (0., v1), (1., v1), (0., v0), (1., v1), (1., v0)])
            triangles.extend(np.asarray([c00, c10, c11, c00, c11, c01], dtype=np.float64).reshape(-1, 3, 3) + origin)
            kinds.extend([8, 8])
        if rw_pts:
            tex = runway_texture(runway["le_ident"], runway["he_ident"], is_con)
            runway_parts.append(part(
                rw_pts, np.arange(len(rw_pts), dtype=np.uint32),
                Material(albedo=tex, roughness=.82), colors=rw_cols, uv=rw_uvs, name=rw_key,
            ))

        normal = np.array([axis[1], -axis[0]])
        # Edge lights, green/red threshold bars, and 4-light PAPI glideslope boxes
        for d in np.arange(4, length - 2, 29):
            for side in (-1, 1):
                p = a + axis * d + normal * side * (half + .45)
                if 0 < p[0] < size and 0 < p[1] < size:
                    y = ya + (yb - ya) * d / length + .18
                    col = (.98, .75, .32) if d > length - 320 else (.98, .96, .88)
                    quad("lights", (p[0] - .18, y, p[1] - .18), (p[0] - .18, y, p[1] + .18),
                         (p[0] + .18, y, p[1] + .18), (p[0] + .18, y, p[1] - .18), col)
        for end_d, col in ((2.0, (.08, .92, .25)), (length - 2.0, (.94, .12, .10))):
            for w in np.arange(-half + 1.5, half - 1.5, 4.0):
                p = a + axis * end_d + normal * w
                if 0 < p[0] < size and 0 < p[1] < size:
                    y = ya + (yb - ya) * end_d / length + .18
                    quad("lights", (p[0] - .2, y, p[1] - .2), (p[0] - .2, y, p[1] + .2),
                         (p[0] + .2, y, p[1] + .2), (p[0] + .2, y, p[1] - .2), col)
        # 4-light PAPI boxes beside touchdown zone
        papi_d = min(310., length * 0.22)
        for box_i in range(4):
            p = a + axis * papi_d + normal * (half + 8.0 + box_i * 4.5)
            if 0 < p[0] < size and 0 < p[1] < size:
                y = ya + (yb - ya) * papi_d / length + .35
                col = (.96, .15, .12) if box_i < 2 else (.98, .98, .96)
                quad("lights", (p[0] - .35, y, p[1] - .35), (p[0] - .35, y, p[1] + .35),
                     (p[0] + .35, y, p[1] + .35), (p[0] + .35, y, p[1] - .35), col)

    # Terminals, Hangars, Jet Bridges & ATC Tower near airport terminal
    for airport, _ in chunk_airports:
        tx, tz = airport["terminal"][0] - ox, airport["terminal"][1] - oz
        if 15 < tx < size - 15 and 15 < tz < size - 15:
            ty = height(tx, tz)
            # Terminal concourse with tinted glass & sloped steel roof
            for bx, bz, bw, bd, bh in ((tx, tz, 64, 24, 13), (tx - 38, tz + 14, 26, 18, 10)):
                quad("glass", (bx - bw * .5, ty, bz + bd * .5), (bx + bw * .5, ty, bz + bd * .5),
                     (bx + bw * .5, ty + bh, bz + bd * .5), (bx - bw * .5, ty + bh, bz + bd * .5), (.10, .24, .34))
                quad("roof", (bx - bw * .5 - 1.5, ty + bh, bz - bd * .5), (bx + bw * .5 + 1.5, ty + bh, bz - bd * .5),
                     (bx + bw * .5 + 1.5, ty + bh + 1.4, bz + bd * .5), (bx - bw * .5 - 1.5, ty + bh + 1.4, bz + bd * .5), (.55, .58, .62))
            # 4 Articulated glass/steel jet bridges
            for g_i in range(4):
                gx = tx - 22 + g_i * 15
                quad("glass", (gx - 1.1, ty + 4.0, tz + 12), (gx + 1.1, ty + 4.0, tz + 12),
                     (gx + 1.1, ty + 5.8, tz + 28), (gx - 1.1, ty + 5.8, tz + 28), (.22, .38, .48))
            # ATC Control Tower + rotating green/white beacon
            ax, az = tx + 46, tz - 18
            for side_a, side_b in (((-2.5, -2.5), (2.5, -2.5)), ((2.5, -2.5), (2.5, 2.5)),
                                   ((2.5, 2.5), (-2.5, 2.5)), ((-2.5, 2.5), (-2.5, -2.5))):
                quad("wall", (ax + side_a[0], ty, az + side_a[1]), (ax + side_b[0], ty, az + side_b[1]),
                     (ax + side_b[0], ty + 42, az + side_b[1]), (ax + side_a[0], ty + 42, az + side_a[1]), (.78, .80, .82))
            quad("glass", (ax - 4.2, ty + 42, az + 4.2), (ax + 4.2, ty + 42, az + 4.2),
                 (ax + 4.2, ty + 46, az + 4.2), (ax - 4.2, ty + 46, az + 4.2), (.12, .32, .42))
            quad("lights", (ax - .4, ty + 47, az - .4), (ax + .4, ty + 47, az - .4),
                 (ax + .4, ty + 47.8, az + .4), (ax - .4, ty + 47.8, az + .4), (.15, .98, .42))

    for polygon, prop in feature_polygons("aeroway"):
        if prop.get("class") not in {"apron", "taxiway"}:
            continue
        for tri in mesh_polygon(polygon):
            batch("apron", [(x, height(x, z) + .10, z) for x, z in reversed(tri)], (.42, .41, .38), 8)
    taxi = layers.get("aeroway", {})
    for f in taxi.get("features", []):
        if f.get("properties", {}).get("class") != "taxiway" or f["geometry"]["type"] != "LineString":
            continue
        pts = np.asarray(f["geometry"]["coordinates"]) * size / taxi.get("extent", 4096)
        for a, b in zip(pts, pts[1:]):
            strip(a, b, 17, .12, "taxi", (.19, .20, .21), 8)
            strip(a, b, .22, .15, "stripe", (.95, .74, .18))

    # Deduplicated Zero-Flicker Buildings & 6 Diverse House Styles
    footprints = []
    style_palettes = (
        ((.64, .52, .38), (.28, .22, .18)),  # 0: Craftsman
        ((.84, .80, .72), (.36, .30, .26)),  # 1: Ranch
        ((.62, .34, .28), (.22, .22, .24)),  # 2: Victorian Townhouse
        ((.88, .90, .92), (.24, .28, .32)),  # 3: Modern Contemporary
        ((.94, .85, .76), (.22, .46, .48)),  # 4: Coastal Villa / Stilt House (GTA 6 pastel)
        ((.88, .82, .68), (.42, .32, .24)),  # 5: Luxury Estate
    )
    for poly, p in feature_polygons("building"):
        # Deduplicate overlapping footprints (IoU > 0.25)
        if any(_iou(poly, existing) > 0.25 for existing in footprints[-24:]):
            continue
        footprints.append(poly)
        ring = list(poly.exterior.coords)
        center = poly.representative_point()
        seed = int(abs(math.sin((center.x + ox) * .171 + (center.y + oz) * .27) * 100006))
        micro_offset = ((seed % 41) - 20) * 0.001  # +-0.02m deterministic offset eliminates Z-fighting

        base = min(height(x, z) for x, z in ring) - 1.0
        try:
            elevation = float(p.get("render_height") or p.get("height") or 0)
        except (ValueError, TypeError):
            elevation = 0.
        if elevation < 1.5:
            elevation = 5.4 + seed % 29 * .14 if poly.area < 260 else 9.2 + seed % 37 * .24
        top = height(center.x, center.y) + min(420., elevation) + micro_offset
        floor = base + max(0., float(p.get("render_min_height", 0) or 0)) + micro_offset

        style_idx = seed % 6
        tint, roof_col = style_palettes[style_idx]
        is_house = elevation < 13.5 and poly.area < 480
        slope = 0.56 if is_house and style_idx != 3 else 0.

        minx, minz, maxx, maxz = poly.bounds
        narrow_x = maxx - minx < maxz - minz
        mid = (minx + maxx) * .5 if narrow_x else (minz + maxz) * .5
        span = ((maxx - minx) if narrow_x else (maxz - minz)) * .5

        def roof_y(x, z):
            return top + slope * max(0., span - abs((x if narrow_x else z) - mid))

        for (ax, az), (bx, bz) in zip(ring, ring[1:]):
            if math.hypot(ax - bx, az - bz) < .1 or (ax == bx and ax in {0, size}) or (az == bz and az in {0, size}):
                continue
            quad("wall", (ax, floor, az), (bx, floor, bz), (bx, roof_y(bx, bz), bz), (ax, roof_y(ax, az), az), tint)
            if floor < height(ax, az) + 2.35:
                walls.append((ox + ax, oz + az, ox + bx, oz + bz))
            width = math.hypot(ax - bx, az - bz)
            if width > 4.2 and elevation > 3.5:
                nx, nz = (bz - az) / width * .045, -(bx - ax) / width * .045
                for k in range(min(20, max(1, int((elevation - 1) / 3.35)))):
                    cy = top - 1.45 - k * 3.35
                    if cy < base + 1.2:
                        break
                    for u in np.arange(1.7, width - 1.1, 3.35):
                        a = (ax + (bx - ax) * (u - .58) / width + nx, az + (bz - az) * (u - .58) / width + nz)
                        b = (ax + (bx - ax) * (u + .58) / width + nx, az + (bz - az) * (u + .58) / width + nz)
                        quad("glass", (a[0], cy - .58, a[1]), (b[0], cy - .58, b[1]), (b[0], cy + .61, b[1]), (a[0], cy + .61, a[1]), (.07, .16, .24))
        roofs = [poly]
        if slope:
            ridge = LineString([(mid, minz - 1), (mid, maxz + 1)] if narrow_x else [(minx - 1, mid), (maxx + 1, mid)])
            roofs = split(poly, ridge).geoms
        for roof_poly in roofs:
            for tri in mesh_polygon(roof_poly):
                batch("roof", [(x, roof_y(x, z), z) for x, z in reversed(tri)], roof_col)

    tree_meshes(key, size, projection.lat, wooded, footprints, mapped_roads, height, batch)
    sign_meshes(key, size, mapped_roads, height, batch)
    aero_exclude = []
    for a, length, axis, half, _, _, _ in runways:
        aero_exclude.append(LineString([a, a + axis * length]).buffer(half + 4.0))
    exclusion_mask = build_exclusion_mask(size, footprints, mapped_roads, water_polys, aero_exclude)
    grass_blades = generate_grass_blades(key, size, exclusion_mask, height)
    lanes, fixtures = create_lanes(mapped_roads, height, origin)
    signals = []
    for end, curb, direction, signal in fixtures:
        foot = end + curb
        y = height(*foot)
        arm = end + curb * .18
        controls = (arm + direction * .10, y + 5.1)
        signals.append((np.array((controls[0][0], controls[1], controls[0][1])) + origin, direction, signal))
        quad("signal post", (foot[0] - .08, y, foot[1] - .07), (foot[0] + .08, y, foot[1] + .07),
             (foot[0] + .08, y + 5.45, foot[1] + .07), (foot[0] - .08, y + 5.45, foot[1] - .07), (.22, .25, .25))
        quad("signal post", (foot[0], y + 5.35, foot[1]), (arm[0], y + 5.35, arm[1]),
             (arm[0], y + 5.48, arm[1]), (foot[0], y + 5.48, foot[1]), (.27, .29, .29))
        side = direction[[1, 0]] * (1, -1) * .18
        a, b = arm - side, arm + side
        quad("signal post", (a[0], y + 4.78, a[1]), (b[0], y + 4.78, b[1]),
             (b[0], y + 5.42, b[1]), (a[0], y + 5.42, a[1]), (.028, .031, .030))

    materials = {
        "earth": terrain_material(),
        "road": road_material(),
        "seabed": Material(roughness=.95),
        "glass": Material(roughness=.14, metalness=.55, clearcoat=.6),
        "lights": Material(roughness=.2, emissive=2.0),
        "foliage": Material(roughness=.82, double_sided=True),
        "signs": Material(roughness=.35, metalness=.25, emissive=.35, double_sided=True),
    }
    output = list(runway_parts)
    for style, (points, colors, uvs) in batches.items():
        output.append(part(
            points, np.arange(len(points), dtype=np.uint32),
            materials.get(style, Material()), colors=colors, uv=uvs, name=style,
        ))
    return Chunk(origin, output, SurfaceBVH(triangles, kinds), walls, size, lanes, signals, grass_blades, exclusion_mask)
