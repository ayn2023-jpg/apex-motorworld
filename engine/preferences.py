"""Display options shared by the menu and renderer."""

from dataclasses import asdict, dataclass
import json

from engine.paths import STATE

PRESETS = {
    "Performance": (.67, False, 1, 4, 60),
    "Balanced": (.85, True, 1, 7, 60),
    "High": (1., True, 1, 10, 90),
    "Ultra": (1.25, True, 2, 14, 120),
}


@dataclass
class Preferences:
    preset: str = "High"
    frame_limit: int = 90
    volume: float = .66
    metric: bool = False

    @classmethod
    def load(cls):
        try:
            data = json.loads((STATE/"settings.json").read_text(encoding="utf-8"))
            if data["preset"] in PRESETS and data["frame_limit"] in (30,60,90,120,144,240):
                return cls(data["preset"],data["frame_limit"],max(0.,min(1.,float(data["volume"]))),
                           data["metric"] is True)
        except (OSError,ValueError,KeyError,TypeError):
            pass
        return cls()

    def save(self):
        target = STATE/"settings.json"
        pending = target.with_suffix(".tmp")
        pending.write_text(json.dumps(asdict(self),indent=2),encoding="utf-8")
        pending.replace(target)
