"""Display options shared by the menu and renderer."""

from dataclasses import asdict, dataclass
import json
from math import isfinite
from uuid import uuid4

from engine.paths import STATE

PRESETS = {
    "Performance": (.67, False, 1, 4, 60),
    "Balanced": (.85, True, 1, 7, 60),
    "High": (1., True, 1, 10, 90),
    "Ultra": (1.25, True, 2, 14, 120),
}


@dataclass
class Preferences:
    preset: str = "Balanced"
    frame_limit: int = 60
    volume: float = .66
    metric: bool = False
    reduce_motion: bool = False
    telemetry: bool = False
    check_updates: bool = True
    traffic: bool = True
    auto_install: bool = True

    @classmethod
    def load(cls):
        try:
            data = json.loads((STATE/"settings.json").read_text(encoding="utf-8"))
            if data["preset"] in PRESETS and data["frame_limit"] in (30,60,90,120,144,240):
                volume = float(data["volume"])
                return cls(data["preset"],data["frame_limit"],max(0.,min(1.,volume)) if isfinite(volume) else .66,
                           data.get("metric") is True,data.get("reduce_motion") is True,
                           data.get("telemetry") is True,data.get("check_updates",True) is True,
                           data.get("traffic",True) is True,data.get("auto_install",True) is True)
        except (OSError,ValueError,KeyError,TypeError):
            pass
        return cls()

    def save(self):
        target = STATE/"settings.json"
        pending = target.with_suffix(f".{uuid4().hex}.tmp")
        try:
            pending.write_text(json.dumps(asdict(self),indent=2),encoding="utf-8")
            pending.replace(target)
        finally:
            pending.unlink(missing_ok=True)
