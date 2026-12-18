"""Version shared by the launcher and the Windows release build."""

import re

from engine.paths import ROOT

PRODUCT = "Grand Touring 1:1"
SHORT_NAME = "GT 1:1"
TAG_PREFIX = "grand-touring-v"
ASSET = "Grand.Touring.Setup.exe"


def version_tuple(value):
    if not re.fullmatch(r"(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})", value):
        raise ValueError("Invalid release version")
    return tuple(map(int, value.split(".")))


VERSION = (ROOT / "VERSION").read_text(encoding="utf-8-sig").strip()
version_tuple(VERSION)
