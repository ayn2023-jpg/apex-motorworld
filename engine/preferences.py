"""Persistent user preferences and live ocean/weather/graphics presets."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from .paths import config_root

WEATHER_PRESETS = {
    "Crystal Tropical Noon": {
        "time_of_day": 12.5,
        "wind_speed": 6.5,
        "water_clarity": 0.96,
        "swell_morph": 0.35,
        "cloud_coverage": 0.30,
    },
    "Golden Hour Sunset": {
        "time_of_day": 18.35,
        "wind_speed": 5.0,
        "water_clarity": 0.85,
        "swell_morph": 0.42,
        "cloud_coverage": 0.44,
    },
    "Calm Glass Lake": {
        "time_of_day": 10.5,
        "wind_speed": 1.2,
        "water_clarity": 0.92,
        "swell_morph": 0.04,
        "cloud_coverage": 0.16,
    },
    "Heavy Offshore Squall": {
        "time_of_day": 15.0,
        "wind_speed": 26.0,
        "water_clarity": 0.38,
        "swell_morph": 0.96,
        "cloud_coverage": 0.88,
    },
    "Midnight Clear": {
        "time_of_day": 23.5,
        "wind_speed": 4.2,
        "water_clarity": 0.72,
        "swell_morph": 0.25,
        "cloud_coverage": 0.12,
    },
}

SPAWN_PRESETS = [
    ("KMSP — Minneapolis-St. Paul Intl", 44.8820, -93.2218, "KMSP"),
    ("Cottage Grove / Woodbury, MN", 44.8277, -92.9461, None),
    ("KMIA — Miami Beach & Intl Airport", 25.7959, -80.2870, "KMIA"),
    ("KLAX — Los Angeles Intl", 33.9416, -118.4085, "KLAX"),
    ("KJFK — New York JFK Intl", 40.6413, -73.7781, "KJFK"),
    ("PHNL — Honolulu Intl", 21.3187, -157.9225, "PHNL"),
]


@dataclass
class Preferences:
    pro_unlocked: bool = False
    gta6_pop_enabled: bool = True
    time_of_day: float = 12.5
    wind_speed: float = 6.5
    water_clarity: float = 0.96
    swell_morph: float = 0.35
    cloud_coverage: float = 0.30
    weather_preset: str = "Crystal Tropical Noon"
    vehicle_kind: str = "car"
    vehicle_id: str = "vesper"
    camera_mode: int = 0
    master_volume: float = 0.78
    engine_volume: float = 0.85
    effects_volume: float = 0.82
    active_spawn: int = 0
    active_server: str = "US-MIDWEST"
    gamertag: str = "Driver01"

    def apply_weather_preset(self, name: str) -> None:
        preset = WEATHER_PRESETS.get(name)
        if not preset:
            return
        self.weather_preset = name
        self.time_of_day = float(preset["time_of_day"])
        self.wind_speed = float(preset["wind_speed"])
        self.water_clarity = float(preset["water_clarity"])
        self.swell_morph = float(preset["swell_morph"])
        self.cloud_coverage = float(preset["cloud_coverage"])

    @property
    def grass_distance(self) -> float:
        return 200.0 if self.pro_unlocked else 85.0

    @property
    def grass_segments(self) -> int:
        return 7 if self.pro_unlocked else 5

    @property
    def ocean_resolution(self) -> int:
        return 512 if self.pro_unlocked else 256

    @property
    def shadow_resolution(self) -> int:
        return 4096 if self.pro_unlocked else 2048

    @property
    def cloud_scale(self) -> float:
        return 1.0 if self.pro_unlocked else 0.5

    @property
    def present_mode(self) -> str:
        return "immediate" if self.pro_unlocked else "fifo"


def load_preferences() -> Preferences:
    path = config_root() / "preferences.json"
    if not path.is_file():
        return Preferences()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        prefs = Preferences()
        for k, v in raw.items():
            if hasattr(prefs, k):
                setattr(prefs, k, v)
        return prefs
    except Exception:
        return Preferences()


def save_preferences(prefs: Preferences) -> None:
    path = config_root() / "preferences.json"
    try:
        path.write_text(json.dumps(asdict(prefs), indent=2), encoding="utf-8")
    except Exception:
        pass
