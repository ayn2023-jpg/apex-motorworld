"""Fetch Terrarium and vector tiles, cache them, and bake offline demo packs."""

import gzip
import json
import math
import os
from pathlib import Path
from threading import Lock
from urllib.parse import urljoin
from urllib.request import Request, urlopen
from uuid import uuid4

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / "city_cache"
ZOOM = 14
TILEJSON = "https://tiles.openfreemap.org/planet"
TERRARIUM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
# Secondary starts put the modeled airfields inside the same city edition.
CITIES = {
    "miami": {"name": "Miami", "starts": [[25.7617, -80.1918, "Miami"], [25.7959, -80.2870, "Miami International"]]},
    "minneapolis": {"name": "Minneapolis", "starts": [[44.9778, -93.2650, "Minneapolis"], [44.8848, -93.2223, "Minneapolis–Saint Paul International"]]},
    "nyc": {"name": "NYC", "starts": [[40.7128, -74.0060, "New York City"], [40.6441, -73.7817, "JFK International"], [40.7734, -73.8722, "LaGuardia"]]},
}
PROVIDERS = {
    "building": "GT_OVERTURE_BUILDINGS", "building_part": "GT_OVERTURE_BUILDING_PARTS",
    "transportation": "GT_OVERTURE_ROADS", "infrastructure": "GT_OVERTURE_INFRASTRUCTURE",
    "landcover": "GT_OVERTURE_LAND", "water": "GT_OVERTURE_WATER", "places": "GT_OVERTURE_PLACES",
}
SUFFIX = {"vector": ".pbf.gz", "elevation": ".png", "features": ".json"}
LOCKS = [Lock() for _ in range(64)]
source_lock = Lock()
extension_lock = Lock()
vector_template = None


def xy(lat, lon, z):
    lat = min(85.05112878, max(-85.05112878, lat))
    n = 2**z
    return (int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n))


def bounds(z, x, y):
    n = 2**z
    latitude = lambda row: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * row / n))))
    return (x / n * 360 - 180, latitude(y + 1), (x + 1) / n * 360 - 180, latitude(y))


def download(url):
    user_agent = os.getenv("GT_TILE_USER_AGENT", "GT11-world/1.0")
    request = Request(url, headers={"User-Agent": user_agent, "Accept-Encoding": "gzip"})
    with urlopen(request, timeout=22) as response:
        payload = response.read(12_000_001)
    if not payload or len(payload) > 12_000_000:
        raise ValueError("Unexpected upstream tile size")
    return payload


def expanded(payload):
    return gzip.decompress(payload) if payload[:2] == b"\x1f\x8b" else payload


def vector_url():
    global vector_template
    with source_lock:
        if vector_template is None:
            tilejson = json.loads(expanded(download(TILEJSON)))
            vector_template = urljoin(TILEJSON, tilejson["tiles"][0])
        return vector_template


def tile_path(root, kind, z, x, y):
    return root / kind / str(z) / str(x) / (str(y) + SUFFIX[kind])


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{uuid4().hex}")
    try:
        temporary.write_bytes(data)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def tile(kind, z, x, y):
    path = tile_path(CACHE, kind, z, x, y)
    with LOCKS[hash(path) % len(LOCKS)]:
        if not path.is_file():
            if kind == "vector":
                data = gzip.compress(expanded(download(vector_url().format(z=z, x=x, y=y))), mtime=0)
            elif kind == "elevation":
                data = expanded(download(TERRARIUM.format(z=z, x=x, y=y)))
                if not data.startswith(b"\x89PNG\r\n\x1a\n"):
                    raise ValueError("Elevation supplier returned invalid PNG")
            else:
                data = json.dumps(geodata(z, x, y), separators=(",", ":")).encode()
            atomic_write(path, data)
    return path


def bake(output, radius):
    for key, city in CITIES.items():
        cells = set()
        for lat, lon, _ in city["starts"]:
            x, y = xy(lat, lon, ZOOM)
            cells.update((x + i, y + j) for i in range(-radius, radius + 1) for j in range(-radius, radius + 1))
        for x, y in sorted(cells):
            for kind in ("vector", "elevation"):
                target = tile_path(output / key, kind, ZOOM, x, y)
                if not target.is_file():
                    atomic_write(target, tile(kind, ZOOM, x, y).read_bytes())
        manifest = dict(city, zoom=ZOOM, tiles=sorted(cells), format=1)
        atomic_write(output / key / "manifest.json", (json.dumps(manifest, ensure_ascii=False) + "\n").encode())
        print(f"Baked {city['name']}: {len(cells)} vector and terrain tiles", flush=True)


def load_extension(connection, name):
    import duckdb

    try:
        connection.execute(f"LOAD {name}")
        return
    except duckdb.Error:
        pass
    platform = connection.execute("PRAGMA platform").fetchone()[0]
    release = "v" + duckdb.__version__
    path = CACHE / "extensions" / release / platform / f"{name}.duckdb_extension"
    with extension_lock:
        if not path.is_file():
            address = f"https://extensions.duckdb.org/{release}/{platform}/{name}.duckdb_extension.gz"
            request = Request(address, headers={"User-Agent": "GT11-world/1.0", "Accept": "application/octet-stream"})
            with urlopen(request, timeout=30) as stream:
                compressed = stream.read(64_000_001)
            if len(compressed) > 64_000_000:
                raise ValueError("Unexpected DuckDB extension size")
            atomic_write(path, gzip.decompress(compressed))
    literal = path.resolve().as_posix().replace("'", "''")
    connection.execute(f"LOAD '{literal}'")


def geodata(z, x, y):
    paths = {theme: os.getenv(key) for theme, key in PROVIDERS.items() if os.getenv(key)}
    if not paths:
        return {}
    import duckdb

    box = bounds(z, x, y)
    with duckdb.connect(config={"threads": "2", "memory_limit": "768MB"}) as db:
        load_extension(db, "spatial")
        fema = os.getenv("GT_FEMA_STRUCTURES", "")
        if any(path.startswith(("http://","https://","s3://")) for path in [*paths.values(), fema]):
            load_extension(db, "httpfs")
            db.execute("SET s3_region='us-west-2'")
        layers = {}
        supported = ("id", "height", "min_height", "num_floors", "class", "subtype", "roof_shape",
                     "roof_color", "facade_color", "facade_material", "building_id", "names", "road",
                     "speed_limits", "level_rules", "flags", "width", "categories", "routes")
        for theme, path in paths.items():
            available = {column[0] for column in db.execute(
                "DESCRIBE SELECT * FROM read_parquet(?, union_by_name=true)", [path]
            ).fetchall()}
            columns = [column for column in supported if column in available]
            fields = "".join(f', to_json(t."{column}")' for column in columns)
            rows = db.execute(
                f"""
                WITH extent AS (SELECT ST_MakeEnvelope(?, ?, ?, ?) AS box)
                SELECT ST_AsGeoJSON(ST_Intersection(t.geometry, extent.box)) AS shape {fields}
                FROM read_parquet(?, union_by_name=true) t, extent
                WHERE ST_Intersects(t.geometry, extent.box)
                LIMIT 12000
                """, [*box, path]
            )
            features = [
                {"geometry": json.loads(row[0]), "properties": {
                    name: json.loads(value) for name, value in zip(columns, row[1:]) if value is not None
                }} for row in rows.fetchall() if row[0]
            ]
            if theme in {"building", "building_part"} and fema and features:
                enrich_occupancy(db, features, box)
            layers[theme] = features
    return layers


def enrich_occupancy(db, features, box):
    candidates = json.dumps([feature["geometry"] for feature in features])
    rows = db.execute(
        """
        WITH footprints AS (
            SELECT CAST(key AS BIGINT) AS idx, ST_GeomFromGeoJSON(value) AS geom FROM json_each(?)
        ), extent AS (SELECT ST_MakeEnvelope(?, ?, ?, ?) AS box),
        fema AS (
            SELECT geometry, OCC_CLS, PRIM_OCC, SQFEET
            FROM read_parquet(?, union_by_name=true), extent
            WHERE ST_Intersects(geometry, extent.box)
        )
        SELECT idx, OCC_CLS, PRIM_OCC, SQFEET
        FROM footprints JOIN fema ON ST_Intersects(geom, geometry)
        QUALIFY row_number() OVER (PARTITION BY idx ORDER BY SQFEET DESC NULLS LAST) = 1
        """, [candidates, *box, os.environ["GT_FEMA_STRUCTURES"]]
    ).fetchall()
    for index, category, use, area in rows:
        features[index]["properties"].update(occupancy=category, primary_use=use, square_feet=area)
