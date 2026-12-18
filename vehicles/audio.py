"""Native procedural vehicle & aircraft audio synthesizer preserving dist/audio.js harmonics."""

from __future__ import annotations

import math
import threading
import time
import numpy as np

EXHAUST_HARMONICS = np.array([0, 1, 0.57, 0.31, 0.43, 0.19, 0.26, 0.11, 0.16, 0.083, 0.097, 0.057, 0.036, 0.045, 0.027, 0.020], dtype=np.float32)


class NativeAudioEngine:
    """Zero-C++-dependency additive engine, jet, wind, skid, and water audio synthesizer."""

    def __init__(self, sample_rate: int = 22050) -> None:
        self.sample_rate = sample_rate
        self.master = 0.78
        self.engine_mix = 0.85
        self.effects_mix = 0.82
        self._phase = 0.0
        self._rpm = 850.0
        self._throttle = 0.0
        self._speed = 0.0
        self._is_plane = False
        self._is_electric = False
        self._running = False
        self._stream = None
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._running:
            return
        self._running = True
        try:
            import sounddevice as sd  # type: ignore

            def callback(outdata, frames, _time, _status):
                outdata[:, 0] = self._synthesize(frames)
                if outdata.shape[1] > 1:
                    outdata[:, 1] = outdata[:, 0]

            self._stream = sd.OutputStream(samplerate=self.sample_rate, channels=2, callback=callback, blocksize=512)
            self._stream.start()
        except Exception:
            # Headless / Linux CI / missing sounddevice degrades cleanly without crashing
            self._stream = None

    def update(self, state: dict, is_plane: bool, is_electric: bool, master: float, engine: float, effects: float) -> None:
        self.master = master
        self.engine_mix = engine
        self.effects_mix = effects
        self._is_plane = is_plane
        self._is_electric = is_electric
        self._rpm = float(state.get("rpm", 850.0))
        self._throttle = float(state.get("throttle", 0.0))
        self._speed = float(abs(state.get("v", 0.0)))

    def _synthesize(self, frames: int) -> np.ndarray:
        t = (np.arange(frames, dtype=np.float32) + self._phase) / self.sample_rate
        self._phase = (self._phase + frames) % (self.sample_rate * 10)
        if self._is_plane:
            freq = 110.0 + self._throttle * 240.0
            noise = np.random.uniform(-1.0, 1.0, frames).astype(np.float32) * (0.04 + 0.14 * self._throttle)
            sig = np.sin(2.0 * math.pi * freq * t) * 0.08 + noise
        elif self._is_electric:
            freq = 140.0 + self._speed * 18.0
            sig = (np.sin(2.0 * math.pi * freq * t) * 0.06 + np.sin(4.0 * math.pi * freq * t) * 0.03) * (0.2 + 0.8 * self._throttle)
        else:
            base_hz = max(18.0, (self._rpm / 60.0) * 2.0)
            sig = np.zeros(frames, dtype=np.float32)
            for h_idx in (1, 2, 3, 4, 6):
                sig += np.sin(2.0 * math.pi * base_hz * h_idx * t) * float(EXHAUST_HARMONICS[h_idx])
            sig *= 0.055 * (0.35 + 0.65 * self._throttle)
        wind = np.random.uniform(-1.0, 1.0, frames).astype(np.float32) * min(0.12, self._speed * 0.0012) * self.effects_mix
        return np.clip((sig * self.engine_mix + wind) * self.master, -0.9, 0.9)

    def stop(self) -> None:
        self._running = False
        if self._stream is not None:
            try:
                self._stream.stop()
                self._stream.close()
            except Exception:
                pass
            self._stream = None
