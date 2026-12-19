"""Check public releases and stage the verified Windows installer."""

import base64
from threading import Event
from time import monotonic
from engine.background import service_workers
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from uuid import uuid4

import requests

from engine.paths import ROOT, STATE
from engine.version import ASSET, TAG_PREFIX, VERSION, version_tuple

REPO = "ayn2023-jpg/apex-motorworld"
API = f"https://api.github.com/repos/{REPO}/releases"


@dataclass(frozen=True)
class Release:
    version: str
    url: str
    digest: str
    length: int


def available(releases, current):
    choices = []
    for release in releases:
        tag = release.get("tag_name", "")
        if not tag.startswith(TAG_PREFIX) or release.get("draft") or release.get("prerelease"):
            continue
        version = tag[len(TAG_PREFIX):]
        try:
            if version_tuple(version) <= version_tuple(current):
                continue
        except ValueError:
            continue
        expected = f"https://github.com/{REPO}/releases/download/{tag}/{ASSET}"
        for asset in release.get("assets", ()):
            digest = asset.get("digest") or ""
            length = asset.get("size", 0)
            if (asset.get("state") == "uploaded" and asset.get("name") == ASSET
                    and asset.get("browser_download_url") == expected
                    and re.fullmatch(r"sha256:[0-9a-f]{64}", digest) and 0 < length < 2_000_000_000):
                choices.append(Release(version, expected, digest[7:], length))
    return max(choices, key=lambda choice: version_tuple(choice.version), default=None)


class Updates:
    def __init__(self, enabled=True, automatic=True):
        self.enabled = enabled and sys.platform == "win32" and getattr(sys, "frozen", False)
        self.cancelled = Event()
        self.next_check = 0.
        self.retry_at = 0.
        self.skipped_version = None
        self.install_requested = False
        self.pending = None
        self.release = None
        self.status = "Check online for a new version."
        self.received = 0
        self.installed = Path(sys.executable).resolve()
        self.staged = None
        notice = STATE / "update-status.txt"
        try:
            if notice.is_file():
                self.status = notice.read_text(encoding="utf-8-sig").strip()
                notice.unlink(missing_ok=True)
        except OSError:
            pass
        if self.enabled and automatic:
            self.check()

    def check(self):
        if self.enabled and self.pending is None and self.staged is None:
            self.status = "Checking for updates"
            self.next_check = monotonic()+1800.
            self.pending = service_workers.submit(self.discover)
            self.operation = "check"

    def tick(self, *, automatic_checks, automatic_downloads, in_menu):
        self.poll()
        if not self.enabled or self.pending or self.staged:
            return
        now = monotonic()
        if (automatic_downloads and in_menu and self.release
                and self.skipped_version != self.release.version and now >= self.retry_at):
            self.download()
        elif automatic_checks and now >= self.next_check:
            self.check()

    def discover(self):
        response = requests.get(API, params={"per_page":30}, timeout=8,
                                headers={"Accept":"application/vnd.github+json"})
        response.raise_for_status()
        return available(response.json(), VERSION)

    def poll(self):
        if self.pending is None or not self.pending.done():
            return
        try:
            result = self.pending.result()
            if self.operation == "check":
                self.release = result
                self.status = f"Version {result.version} is ready to download." if result else "You’re up to date."
            else:
                self.staged = result
                self.status = "Update verified. Close the game and install when ready."
        except InterruptedError:
            self.install_requested = False
            self.skipped_version = self.release.version
            self.status = "Download canceled. You can try again."
        except (OSError, ValueError, requests.RequestException):
            self.install_requested = False
            if self.operation == "download":
                self.retry_at = monotonic() + 300.
            else:
                self.next_check = monotonic() + 300.
            self.status = ("Could not check for updates. Try again online." if self.operation == "check"
                           else "Download failed. Your current build is intact.")
        finally:
            self.pending = None

    def download(self, *, restart_when_ready=False):
        if self.release and self.pending is None and self.staged is None:
            self.cancelled.clear()
            self.install_requested = restart_when_ready
            self.skipped_version = None
            self.retry_at = 0.
            self.operation = "download"
            self.received = 0
            self.status = "Downloading update"
            self.pending = service_workers.submit(self.fetch, self.release)

    def fetch(self, release):
        stage = STATE / f"gt-setup-{uuid4().hex}.exe"
        digest = hashlib.sha256()
        try:
            with stage.open("xb") as output, requests.get(release.url, stream=True, timeout=(10,12)) as source:
                source.raise_for_status()
                for chunk in source.iter_content(512*1024):
                    if self.cancelled.is_set():
                        raise InterruptedError("Update download canceled")
                    self.received += len(chunk)
                    if self.received > release.length:
                        raise ValueError("Unexpected download size")
                    digest.update(chunk)
                    output.write(chunk)
                output.flush()
                os.fsync(output.fileno())
            if self.cancelled.is_set():
                raise InterruptedError("Update download canceled")
            if self.received != release.length or digest.hexdigest() != release.digest:
                raise ValueError("Update checksum mismatch")
            return stage
        except Exception:
            stage.unlink(missing_ok=True)
            raise

    def restart(self, relaunch=True):
        if self.staged is None or self.release is None:
            return False
        settings = dict(pid=os.getpid(), current=str(self.installed), staged=str(self.staged),
                        sha=self.release.digest, state=str(STATE), version=self.release.version, relaunch=relaunch)
        encoded = base64.b64encode(json.dumps(settings).encode()).decode()
        self.install_requested = False
        try:
            source = (ROOT/"engine"/"restart-update.ps1").read_text(encoding="utf-8-sig")
            command = base64.b64encode(source.replace("__UPDATE_DATA__", encoded).encode("utf-16-le")).decode()
            shell = Path(os.environ["SystemRoot"]) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
            subprocess.Popen([str(shell),"-NoProfile","-NonInteractive","-EncodedCommand",command],
                             creationflags=subprocess.CREATE_NO_WINDOW,
                             env={**os.environ, "PYINSTALLER_RESET_ENVIRONMENT":"1"})
        except (OSError, KeyError):
            self.status = "Could not start Windows Setup. Try again."
            return False
        self.staged = None
        return True

    def cancel(self):
        self.cancelled.set()

    def close(self):
        self.cancel()
        if self.pending:
            self.pending.cancel()
        if self.staged:
            try:
                self.staged.unlink(missing_ok=True)
            except OSError:
                pass
