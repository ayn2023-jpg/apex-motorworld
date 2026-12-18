"""Cross-platform path and cache directory resolution for source and PyInstaller builds."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from dotenv import load_dotenv


def app_root() -> Path:
    """Return the root directory containing bundled shaders, vehicles, and assets."""
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        return Path(meipass)
    return Path(__file__).resolve().parent.parent


def resolve_asset(*parts: str) -> Path:
    """Resolve a relative resource path inside either frozen _MEIPASS or source root."""
    return app_root().joinpath(*parts)


def cache_root() -> Path:
    """Return the local persistent cache directory (./city_cache/ or Windows %LOCALAPPDATA%)."""
    override = os.environ.get("GT_CACHE_DIR")
    if override:
        path = Path(override)
    elif getattr(sys, "frozen", False):
        local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        path = Path(local_app_data) / "GT 1-1" / "city_cache"
    else:
        path = app_root() / "city_cache"
    path.mkdir(parents=True, exist_ok=True)
    return path


def config_root() -> Path:
    """Return writable user configuration directory."""
    if getattr(sys, "frozen", False):
        local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        path = Path(local_app_data) / "GT 1-1"
    else:
        path = app_root()
    path.mkdir(parents=True, exist_ok=True)
    return path


def init_env() -> None:
    """Load optional .env configuration next to the executable or project root."""
    candidates = [app_root() / ".env", Path.cwd() / ".env", config_root() / ".env"]
    for env_path in candidates:
        if env_path.is_file():
            load_dotenv(env_path, override=False)
            break
