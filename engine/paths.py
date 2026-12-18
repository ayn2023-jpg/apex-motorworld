"""Paths for source and single-file Windows deployments."""

import os
import sys
from pathlib import Path

ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1]))
ASSETS = ROOT / "dist" / "assets"
STATE = Path(os.getenv("LOCALAPPDATA", Path.home())) / "GT 101"
CITY_CACHE = STATE / "city_cache"
