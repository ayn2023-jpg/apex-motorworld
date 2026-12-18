"""Record clean exits and write diagnostic reports outside the executable."""

import faulthandler
import logging
from pathlib import Path

from engine.paths import STATE

LOG = logging.getLogger(__name__)


class SessionRecovery:
    def __init__(self, enabled):
        self.path = STATE / "session-active"
        self.active = enabled
        self.faults = None
        self.recovered = False
        if not enabled:
            return
        try:
            self.recovered = self.path.exists()
            self.path.touch()
            self.faults = (STATE / "native-fault.log").open("a", encoding="utf-8")
            faulthandler.enable(self.faults)
        except OSError:
            LOG.warning("Could not initialize session diagnostics", exc_info=True)

    def close(self, clean):
        if self.faults is not None:
            faulthandler.disable()
            self.faults.close()
        if self.active and clean:
            try:
                self.path.unlink(missing_ok=True)
            except OSError:
                LOG.warning("Could not clear session recovery state")
