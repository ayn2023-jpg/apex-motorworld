"""Async terrain streaming with OurAirports CSV caching, DuckDB Spatial, and disk-backed source tiles."""

from concurrent.futures import ThreadPoolExecutor
import csv
from dataclasses import dataclass
import gzip
from io import StringIO
import json
import math
from urllib.request import Request, urlopen

import mapbox_vector_tile
import numpy as np
from PIL import Image

from engine.paths import CITY_CACHE, ROOT
import world_tiles

world_tiles.CACHE = CITY_CACHE
N = 2 ** 14
EARTH = 40_075_016.6856
LOCATIONS = (
    ("Minneapolis - St. Paul | KMSP", 44.8820, -93.2218, "KMSP"),
    ("Cottage Grove / Woodbury, MN", 44.8277, -92.9461, "KMSP"),
    ("Miami Beach & MIA | KMIA", 25.7959, -80.2870, "KMIA"),
    ("Miami Beach", 25.7907, -80.1301, "KMIA"),
    ("Los Angeles | KLAX", 33.9416, -118.4085, "KLAX"),
    ("New York | KJFK", 40.6413, -73.7781, "KJFK"),
)

OURAIRPORTS_AIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv"
OURAIRPORTS_RUNWAYS_URL = "https://davidmegginson.github.io/ourairports-data/runways.csv"


def to_mercator(lat, lon):
    latitude = math.radians(max(-85.05112878, min(85.05112878, lat)))
    return (lon + 180) / 360, (1 - math.asinh(math.tan(latitude)) / math.pi) / 2


@dataclass(frozen=True)
class Projection:
    lat: float
    lon: float

    @property
    def scale(self):
        return EARTH * math.cos(math.radians(self.lat))

    def local(self, lat, lon):
        u, v = to_mercator(lat, lon)
        return self.to_local(u, v)

    def to_local(self, u, v):
        a, b = to_mercator(self.lat, self.lon)
        return (u - a) * self.scale, (v - b) * self.scale

    def gps(self, x, z):
        u, v = to_mercator(self.lat, self.lon)
        return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (v + z / self.scale))))), (u + x / self.scale) * 360 - 180

    def tile(self, x, z):
        lat, lon = self.gps(x, z)
        u, v = to_mercator(lat, lon)
        return math.floor(u * N), math.floor(v * N)


class FloatingOrigin:
    def __init__(self):
        self.offset = np.zeros(3, dtype=np.float64)

    def update(self, position):
        pos = np.asarray(position, dtype=np.float64)
        if np.linalg.norm(pos - self.offset) > 500.:
            self.offset = pos.copy()
            self.offset[1] = 0.
        return self.offset


PACKS = ROOT / "dist" / "demo_tiles"


def ensure_ourairports():
    """Download and cache OurAirports CSVs locally in ./city_cache/ with safe offline fallback."""
    cache_dir = CITY_CACHE / "ourairports"
    airports_csv = cache_dir / "airports.csv"
    runways_csv = cache_dir / "runways.csv"
    for target, url in ((airports_csv, OURAIRPORTS_AIRPORTS_URL), (runways_csv, OURAIRPORTS_RUNWAYS_URL)):
        if target.is_file():
            continue
        try:
            req = Request(url, headers={"User-Agent": "GT11-world/1.0"})
            with urlopen(req, timeout=10) as resp:
                data = resp.read(25_000_000)
            if data and b"," in data[:256]:
                world_tiles.atomic_write(target, data)
        except Exception:
            pass
    return airports_csv, runways_csv


def load_ourairports_catalog():
    """Parse cached OurAirports CSVs (if available) merged with bundled native-airports.json."""
    bundled = {}
    native_path = ROOT / "world" / "native-airports.json"
    if native_path.is_file():
        bundled = json.loads(native_path.read_text(encoding="utf-8"))
    elif (ROOT / "dist" / "gt-airports.json").is_file():
        bundled = json.loads((ROOT / "dist" / "gt-airports.json").read_text(encoding="utf-8"))

    airports_csv, runways_csv = ensure_ourairports()
    if not (airports_csv.is_file() and runways_csv.is_file()):
        return bundled

    try:
        ap_coords = {}
        with airports_csv.open("r", encoding="utf-8", errors="ignore") as f:
            for row in csv.DictReader(f):
                if row.get("type") not in {"large_airport", "medium_airport"}:
                    continue
                ident = (row.get("ident") or "").strip()
                if not ident:
                    continue
                try:
                    ap_coords[ident] = (float(row["latitude_deg"]), float(row["longitude_deg"]))
                except (KeyError, ValueError):
                    continue

        extra_runways = {}
        with runways_csv.open("r", encoding="utf-8", errors="ignore") as f:
            for row in csv.DictReader(f):
                ident = (row.get("airport_ident") or "").strip()
                if ident not in ap_coords or row.get("closed") == "1":
                    continue
                try:
                    lat_a, lon_a = float(row["le_latitude_deg"]), float(row["le_longitude_deg"])
                    lat_b, lon_b = float(row["he_latitude_deg"]), float(row["he_longitude_deg"])
                    width = float(row.get("width_ft") or 150) * 0.3048
                    ay = float(row["le_elevation_ft"]) * 0.3048 if row.get("le_elevation_ft") else None
                    by = float(row["he_elevation_ft"]) * 0.3048 if row.get("he_elevation_ft") else None
                except (KeyError, ValueError):
                    continue
                le_id = (row.get("le_ident") or "09").strip()
                he_id = (row.get("he_ident") or "27").strip()
                rw = {
                    "name": f"{le_id}/{he_id}",
                    "le_ident": le_id,
                    "he_ident": he_id,
                    "a": [lat_a, lon_a],
                    "b": [lat_b, lon_b],
                    "width": width,
                    "surface": (row.get("surface") or "ASP").strip()[:4],
                }
                if ay is not None:
                    rw["ay"] = ay
                if by is not None:
                    rw["by"] = by
                extra_runways.setdefault(ident, []).append(rw)

        merged = dict(bundled)
        for ident, runways in extra_runways.items():
            if ident not in merged:
                merged[ident] = {"terminal": list(ap_coords[ident]), "runways": runways}
        return merged
    except Exception:
        return bundled


def source_tile(kind, x, y):
    for pack in ("minneapolis", "miami", "nyc"):
        path = world_tiles.tile_path(PACKS / pack, kind, 14, x, y)
        if path.is_file():
            return path
    return world_tiles.tile(kind, 14, x, y)


def tile_payload(x, y):
    elevation = source_tile("elevation", x, y)
    pixels = np.asarray(Image.open(elevation).convert("RGB"), dtype=np.float32)
    dem = pixels[:, :, 0] * 256 + pixels[:, :, 1] + pixels[:, :, 2] / 256 - 32768
    try:
        vector = source_tile("vector", x, y).read_bytes()
        if vector.startswith(b"\x1f\x8b"):
            vector = gzip.decompress(vector)
        layers = mapbox_vector_tile.decode(vector, default_options={"y_coord_down": True})
    except (OSError, ValueError):
        layers = {}
    try:
        features = json.loads(world_tiles.tile("features", 14, x, y).read_text(encoding="utf-8"))
    except Exception:
        features = {}
    return dem, layers, features


class DataStreamer:
    def __init__(self, projection, airports, radius=1):
        self.projection = projection
        self.airports = airports
        self.radius = radius
        self.executor = ThreadPoolExecutor(max_workers=3, thread_name_prefix="world")
        self.jobs = {}
        self.loaded = {}
        self.errors = {}

    def update(self, x, z):
        center = self.projection.tile(x, z)
        wanted = {(center[0] + i, center[1] + j)
                  for i in range(-self.radius, self.radius + 1)
                  for j in range(-self.radius, self.radius + 1)}
        removed = []
        for key in tuple(self.loaded):
            if key not in wanted:
                removed.append(key)
                del self.loaded[key]
        for key, job in tuple(self.jobs.items()):
            if key not in wanted and job.cancel():
                del self.jobs[key]
        for key in sorted(wanted, key=lambda k: abs(k[0] - center[0]) + abs(k[1] - center[1])):
            if key not in self.jobs and key not in self.loaded and key not in self.errors:
                self.jobs[key] = self.executor.submit(self._load, key)
        return removed

    def _load(self, key):
        from world.mesher_cities import make_chunk
        dem, layers, features = tile_payload(*key)
        return make_chunk(self.projection, key, dem, layers, self.airports, features)

    def poll(self):
        for key, job in tuple(self.jobs.items()):
            if job.done():
                del self.jobs[key]
                try:
                    chunk = job.result()
                except Exception as exc:
                    self.errors[key] = str(exc)
                    continue
                self.loaded[key] = chunk
                yield key, chunk

    def patch(self, x, z, radius=18):
        triangles = []
        walls = []
        for chunk in self.loaded.values():
            dx, dz = x - chunk.origin[0], z - chunk.origin[2]
            if dx < -radius or dz < -radius or dx > chunk.size + radius or dz > chunk.size + radius:
                continue
            triangles.extend(chunk.surface.patch(x, z, radius))
            walls.extend(wall for wall in chunk.walls
                         if min(wall[0], wall[2]) - radius <= x <= max(wall[0], wall[2]) + radius
                         and min(wall[1], wall[3]) - radius <= z <= max(wall[1], wall[3]) + radius)
        return triangles, walls

    def close(self):
        self.executor.shutdown(wait=False, cancel_futures=True)
