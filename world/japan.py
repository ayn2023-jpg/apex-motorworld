"""Offline loader for the seven bundled Japan driving regions (Sapporo, Mutsu, Ajigasawa, Morioka, Miyako, Muroran, Sarabetsu)."""

from __future__ import annotations

import json
from pathlib import Path
from engine.paths import resolve_asset

JAPAN_REGION_PRESETS = [
    ("sapporo", "Sapporo · Hokkaido", 43.0618, 141.3545),
    ("mutsu", "Mutsu · Aomori", 41.2927, 141.2167),
    ("ajigasawa", "Ajigasawa · Aomori", 40.7817, 140.2089),
    ("morioka", "Morioka · Iwate", 39.7020, 141.1545),
    ("miyako", "Miyako · Iwate", 39.6414, 141.9572),
    ("muroran", "Muroran · Hokkaido", 42.3152, 140.9739),
    ("sarabetsu", "Sarabetsu · Hokkaido", 42.6510, 143.1970),
]


def load_japan_regions() -> list[dict]:
    path = resolve_asset("tools", "japan-regions.json")
    if path.is_file():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, list) and data:
                return data
        except Exception:
            pass
    return [{"id": r[0], "name": r[1], "lat": r[2], "lon": r[3]} for r in JAPAN_REGION_PRESETS]


def region_asset_dir(region_id: str) -> Path:
    return resolve_asset("dist", "assets", region_id)
