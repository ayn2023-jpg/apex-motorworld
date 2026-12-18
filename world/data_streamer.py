"""Async background DuckDB Spatial, Terrarium DEM, OurAirports CSV, and OSM aeroway streamer with ./city_cache/."""

from __future__ import annotations

import csv
import io
import json
import math
import os
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
import numpy as np
from PIL import Image
import requests

from engine.paths import cache_root, resolve_asset

TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
OURAIRPORTS_AIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv"
OURAIRPORTS_RUNWAYS_URL = "https://davidmegginson.github.io/ourairports-data/runways.csv"
OVERPASS_URL = "https://overpass-api.de/api/interpreter"


@dataclass
class WorldChunkData:
    center_lat: float
    center_lon: float
    elevation_grid: np.ndarray  # float32 (N, N) meters
    grid_span_m: float
    buildings: list[dict] = field(default_factory=list)
    roads: list[dict] = field(default_factory=list)
    bridges: list[dict] = field(default_factory=list)
    airports: list[dict] = field(default_factory=list)
    aeroway_features: list[dict] = field(default_factory=list)
    signs: list[dict] = field(default_factory=list)
    canopy_points: list[tuple[float, float, float]] = field(default_factory=list)


class DataStreamer:
    """Streams real-world GIS data asynchronously and caches everything in ./city_cache/."""

    def __init__(self, max_workers: int = 3) -> None:
        self.cache_dir = cache_root()
        self.executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="gt_stream")
        self.ua = os.environ.get("GT_TILE_USER_AGENT", "GT-1-1/1.0")
        self._native_airports = json.loads(resolve_asset("world", "native-airports.json").read_text(encoding="utf-8"))
        self._airports_cache: list[dict] | None = None

    def request_chunk(self, lat: float, lon: float, span_m: float = 1600.0) -> Future[WorldChunkData]:
        return self.executor.submit(self._load_chunk_sync, float(lat), float(lon), float(span_m))

    def load_chunk_sync(self, lat: float, lon: float, span_m: float = 1600.0) -> WorldChunkData:
        return self._load_chunk_sync(lat, lon, span_m)

    def _load_chunk_sync(self, lat: float, lon: float, span_m: float) -> WorldChunkData:
        elev = self._fetch_terrarium_patch(lat, lon, grid_n=65, span_m=span_m)
        airports = self._query_airports_bbox(lat, lon, radius_deg=0.18)
        aeroway = self._query_osm_aeroway(lat, lon, radius_deg=0.06)
        buildings, roads, bridges, signs = self._query_duckdb_or_osm(lat, lon, span_m)
        canopy = self._synthesize_or_query_canopy(lat, lon, span_m, roads, buildings)
        return WorldChunkData(
            center_lat=lat,
            center_lon=lon,
            elevation_grid=elev,
            grid_span_m=span_m,
            buildings=buildings,
            roads=roads,
            bridges=bridges,
            airports=airports,
            aeroway_features=aeroway,
            signs=signs,
            canopy_points=canopy,
        )

    def _latlon_to_tile(self, lat: float, lon: float, zoom: int) -> tuple[int, int]:
        lat_rad = math.radians(max(-85.0, min(85.0, lat)))
        n = 1 << zoom
        x = int((lon + 180.0) / 360.0 * n)
        y = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
        return max(0, min(n - 1, x)), max(0, min(n - 1, y))

    def _fetch_terrarium_patch(self, lat: float, lon: float, grid_n: int = 65, span_m: float = 1600.0) -> np.ndarray:
        z = 14
        tx, ty = self._latlon_to_tile(lat, lon, z)
        cache_file = self.cache_dir / f"terrarium_{z}_{tx}_{ty}.png"
        if not cache_file.is_file():
            try:
                resp = requests.get(
                    TERRARIUM_URL.format(z=z, x=tx, y=ty),
                    headers={"User-Agent": self.ua},
                    timeout=5.0,
                )
                if resp.ok and resp.content[:4] == b"\x89PNG":
                    cache_file.write_bytes(resp.content)
            except Exception:
                pass

        if cache_file.is_file():
            try:
                arr = np.asarray(Image.open(cache_file).convert("RGB"), dtype=np.float32)
                elev_tile = (arr[:, :, 0] * 256.0 + arr[:, :, 1] + arr[:, :, 2] / 256.0) - 32768.0
                # Resample down to grid_n x grid_n
                idx = np.linspace(0, elev_tile.shape[0] - 1, grid_n).astype(np.int32)
                patch = elev_tile[np.ix_(idx, idx)]
                return np.ascontiguousarray(patch.astype(np.float32))
            except Exception:
                pass

        # Deterministic offline fallback elevation aligned with major airport surveys
        base_alt = 252.0 if abs(lat - 44.88) < 0.25 else (34.0 if abs(lat - 33.94) < 0.25 else 3.5)
        xs = np.linspace(-span_m * 0.5, span_m * 0.5, grid_n, dtype=np.float32)
        zz, xx = np.meshgrid(xs, xs, indexing="ij")
        undulation = np.sin(xx * 0.004) * np.cos(zz * 0.004) * 2.2
        return np.ascontiguousarray((base_alt + undulation).astype(np.float32))

    def _ensure_ourairports_cached(self) -> tuple[Path, Path]:
        ap_csv = self.cache_dir / "airports.csv"
        rw_csv = self.cache_dir / "runways.csv"
        for url, dest in ((OURAIRPORTS_AIRPORTS_URL, ap_csv), (OURAIRPORTS_RUNWAYS_URL, rw_csv)):
            if not dest.is_file():
                try:
                    resp = requests.get(url, headers={"User-Agent": self.ua}, timeout=8.0)
                    if resp.ok and len(resp.content) > 1024:
                        dest.write_bytes(resp.content)
                except Exception:
                    pass
        return ap_csv, rw_csv

    def _query_airports_bbox(self, lat: float, lon: float, radius_deg: float = 0.2) -> list[dict]:
        results: list[dict] = []
        # Always include matching bundled native-airports.json entries first
        for code, info in self._native_airports.items():
            tlat, tlon = info["terminal"]
            if abs(tlat - lat) <= radius_deg and abs(tlon - lon) <= radius_deg:
                results.append({"code": code, "terminal": info["terminal"], "runways": info["runways"]})

        ap_csv, rw_csv = self._ensure_ourairports_cached()
        if not results and ap_csv.is_file() and rw_csv.is_file():
            try:
                nearby_idents: dict[str, dict] = {}
                with ap_csv.open("r", encoding="utf-8", errors="ignore") as f:
                    for row in csv.DictReader(f):
                        try:
                            alat = float(row["latitude_deg"])
                            alon = float(row["longitude_deg"])
                        except Exception:
                            continue
                        if abs(alat - lat) <= radius_deg and abs(alon - lon) <= radius_deg and "airport" in row.get("type", ""):
                            nearby_idents[row["ident"]] = {
                                "code": row["ident"],
                                "terminal": [alat, alon],
                                "runways": [],
                            }
                if nearby_idents:
                    with rw_csv.open("r", encoding="utf-8", errors="ignore") as f:
                        for row in csv.DictReader(f):
                            ident = row.get("airport_ident")
                            if ident not in nearby_idents:
                                continue
                            try:
                                nearby_idents[ident]["runways"].append({
                                    "name": f"{row.get('le_ident','09')}/{row.get('he_ident','27')}",
                                    "a": [float(row["le_latitude_deg"]), float(row["le_longitude_deg"])],
                                    "b": [float(row["he_latitude_deg"]), float(row["he_longitude_deg"])],
                                    "width": float(row.get("width_ft") or 150.0) * 0.3048,
                                    "ay": float(row.get("le_elevation_ft") or 0.0) * 0.3048,
                                    "by": float(row.get("he_elevation_ft") or 0.0) * 0.3048,
                                    "surface": row.get("surface") or "ASP",
                                })
                            except Exception:
                                continue
                    results.extend(v for v in nearby_idents.values() if v["runways"])
            except Exception:
                pass
        return results

    def _query_osm_aeroway(self, lat: float, lon: float, radius_deg: float = 0.06) -> list[dict]:
        cache_file = self.cache_dir / f"aeroway_{lat:.3f}_{lon:.3f}.json"
        if cache_file.is_file():
            try:
                return json.loads(cache_file.read_text(encoding="utf-8"))
            except Exception:
                pass
        s, w, n, e = lat - radius_deg, lon - radius_deg, lat + radius_deg, lon + radius_deg
        query = (
            f'[out:json][timeout:10];('
            f'way["aeroway"~"taxiway|apron|terminal|hangar|jet_bridge"]({s},{w},{n},{e});'
            f'node["aeroway"~"gate|tower"]({s},{w},{n},{e});'
            f');out body geom;'
        )
        try:
            resp = requests.post(OVERPASS_URL, data={"data": query}, headers={"User-Agent": self.ua}, timeout=6.0)
            if resp.ok:
                elements = resp.json().get("elements", [])
                cache_file.write_text(json.dumps(elements), encoding="utf-8")
                return elements
        except Exception:
            pass
        return []

    def _query_duckdb_or_osm(self, lat: float, lon: float, span_m: float) -> tuple[list[dict], list[dict], list[dict], list[dict]]:
        """Query DuckDB Spatial Parquet (Overture/FEMA/NBI) if configured, with local ./city_cache/ + street fallback."""
        cache_file = self.cache_dir / f"city_{lat:.3f}_{lon:.3f}.json"
        if cache_file.is_file():
            try:
                d = json.loads(cache_file.read_text(encoding="utf-8"))
                return d["buildings"], d["roads"], d["bridges"], d["signs"]
            except Exception:
                pass

        buildings: list[dict] = []
        roads: list[dict] = []
        bridges: list[dict] = []
        signs: list[dict] = []

        ov_buildings = os.environ.get("GT_OVERTURE_BUILDINGS")
        ov_roads = os.environ.get("GT_OVERTURE_ROADS")
        if ov_buildings or ov_roads:
            try:
                import duckdb  # type: ignore
                con = duckdb.connect()
                con.execute("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs;")
                dlat = (span_m * 0.5) / 111320.0
                dlon = dlat / max(0.2, math.cos(math.radians(lat)))
                if ov_buildings:
                    rows = con.execute(
                        "SELECT id, height, ST_AsGeoJSON(geometry) FROM read_parquet(?) "
                        "WHERE bbox.xmin BETWEEN ? AND ? AND bbox.ymin BETWEEN ? AND ? LIMIT 450",
                        [ov_buildings, lon - dlon, lon + dlon, lat - dlat, lat + dlat],
                    ).fetchall()
                    for bid, bh, geo in rows:
                        g = json.loads(geo)
                        if g.get("type") == "Polygon":
                            buildings.append({"id": str(bid), "height": float(bh or 12.0), "ring": g["coordinates"][0], "part": False})
                if ov_roads:
                    rows = con.execute(
                        "SELECT id, class, ST_AsGeoJSON(geometry) FROM read_parquet(?) "
                        "WHERE bbox.xmin BETWEEN ? AND ? AND bbox.ymin BETWEEN ? AND ? LIMIT 400",
                        [ov_roads, lon - dlon, lon + dlon, lat - dlat, lat + dlat],
                    ).fetchall()
                    for rid, rcls, geo in rows:
                        g = json.loads(geo)
                        if g.get("type") == "LineString":
                            roads.append({"id": str(rid), "class": rcls or "secondary", "coords": g["coordinates"]})
            except Exception:
                pass

        # Ensure rich navigable city grid & sample landmarks around spawn even when offline
        if not roads:
            step = 0.0018
            for i in range(-3, 4):
                roads.append({"id": f"ns_{i}", "class": "primary" if i == 0 else "residential", "coords": [[lon + i * step, lat - 0.006], [lon + i * step, lat + 0.006]]})
                roads.append({"id": f"ew_{i}", "class": "primary" if i == 0 else "residential", "coords": [[lon - 0.006, lat + i * step], [lon + 0.006, lat + i * step]]})
            bridges.append({
                "id": "nbi_overpass_1",
                "coords": [[lon - 0.0045, lat + 0.0022], [lon - 0.0015, lat + 0.0022], [lon + 0.0015, lat + 0.0022], [lon + 0.0045, lat + 0.0022]],
                "deck_height": 7.5,
                "width": 14.0,
            })
        if not buildings:
            rng = np.random.default_rng(int(abs(lat * 1000 + lon * 1000)) & 0xFFFFFFFF)
            for bx_i in range(-3, 3):
                for bz_i in range(-3, 3):
                    if bx_i in (0, -1) and bz_i in (0, -1):
                        continue  # keep airport/spawn plaza clear
                    cx = lon + (bx_i + 0.5) * 0.0016 + 0.0003
                    cy = lat + (bz_i + 0.5) * 0.0016 + 0.0003
                    hw = 0.00018 + float(rng.random()) * 0.00012
                    hd = 0.00015 + float(rng.random()) * 0.00012
                    h = float(7.0 + rng.random() * 28.0)
                    buildings.append({
                        "id": f"b_{bx_i}_{bz_i}",
                        "height": h,
                        "style": abs(bx_i * 7 + bz_i * 13) % 6,
                        "ring": [[cx - hw, cy - hd], [cx + hw, cy - hd], [cx + hw, cy + hd], [cx - hw, cy + hd], [cx - hw, cy - hd]],
                        "part": False,
                    })
                    if h > 16.0:
                        signs.append({"id": f"store_{bx_i}_{bz_i}", "lon": cx, "lat": cy - hd, "kind": "storefront", "label": "GT PLAZA"})
            signs.append({"id": "gantry_1", "lon": lon + 0.0009, "lat": lat - 0.0009, "kind": "gantry", "label": "I-494 · KMSP AIRPORT"})
            signs.append({"id": "stop_1", "lon": lon - 0.0009, "lat": lat + 0.0009, "kind": "stop", "label": "STOP"})

        try:
            cache_file.write_text(json.dumps({"buildings": buildings, "roads": roads, "bridges": bridges, "signs": signs}), encoding="utf-8")
        except Exception:
            pass
        return buildings, roads, bridges, signs

    def _synthesize_or_query_canopy(self, lat: float, lon: float, span_m: float, roads: list[dict], buildings: list[dict]) -> list[tuple[float, float, float]]:
        rng = np.random.default_rng(int(abs(lat * 500 + lon * 500)) & 0xFFFFFFFF)
        pts: list[tuple[float, float, float]] = []
        dlat = (span_m * 0.38) / 111320.0
        dlon = dlat / max(0.2, math.cos(math.radians(lat)))
        for _ in range(90):
            tlon = lon + (float(rng.random()) * 2.0 - 1.0) * dlon
            tlat = lat + (float(rng.random()) * 2.0 - 1.0) * dlat
            height = float(6.0 + rng.random() * 14.0)
            pts.append((tlat, tlon, height))
        return pts

    def shutdown(self) -> None:
        self.executor.shutdown(wait=False)
