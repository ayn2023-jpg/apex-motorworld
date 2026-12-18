"""Zero-setup paho-mqtt TLS WebSocket multiplayer client (wss://broker.emqx.io:8084/mqtt)."""

from __future__ import annotations

import json
import re
import ssl
import time
import uuid
from dataclasses import dataclass, field

try:
    import paho.mqtt.client as mqtt  # type: ignore
except Exception:
    mqtt = None  # type: ignore

PREMADE_SERVERS = ("US-MIDWEST", "US-EAST", "US-WEST", "GLOBAL-USA")
BROKER_HOST = "broker.emqx.io"
BROKER_PORT = 8084
BROKER_PATH = "/mqtt"
TOPIC_PREFIX = "gt1to1_v1/lobby"


@dataclass
class RemotePlayer:
    player_id: str
    gamertag: str
    lat: float
    lon: float
    y: float
    yaw: float
    pitch: float
    roll: float
    kind: str
    vehicle_id: str
    last_seen: float = field(default_factory=time.monotonic)


class MultiplayerClient:
    """Thread-safe MQTT over TLS WebSockets client with 15 Hz rate guard and LWT cleanup."""

    def __init__(self, gamertag: str = "Driver01") -> None:
        self.player_id = uuid.uuid4().hex[:12]
        self.gamertag = gamertag
        self.server_id = "US-MIDWEST"
        self.connected = False
        self.remote_players: dict[str, RemotePlayer] = {}
        self._client = None
        self._last_pub = 0.0
        self._min_interval = 1.0 / 15.0  # 15 Hz rate-limit guard

    @staticmethod
    def sanitize_room(room_id: str) -> str:
        cleaned = re.sub(r"[^A-Za-z0-9_-]", "", room_id.strip())
        return (cleaned or "US-MIDWEST")[:32]

    def connect(self, server_id: str, gamertag: str | None = None) -> None:
        self.disconnect()
        self.server_id = self.sanitize_room(server_id)
        if gamertag:
            self.gamertag = gamertag[:24]
        if mqtt is None:
            return
        try:
            client = mqtt.Client(
                callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
                client_id=f"gt11_{self.player_id}",
                transport="websockets",
            )
            client.ws_set_options(path=BROKER_PATH)
            client.tls_set(cert_reqs=ssl.CERT_REQUIRED)
            topic = f"{TOPIC_PREFIX}/{self.server_id}/players/{self.player_id}"
            client.will_set(topic, payload=b"", qos=0, retain=True)
            client.on_connect = self._on_connect
            client.on_message = self._on_message
            client.on_disconnect = self._on_disconnect
            client.connect_async(BROKER_HOST, BROKER_PORT, keepalive=30)
            client.loop_start()
            self._client = client
        except Exception as exc:
            print(f"[Multiplayer] Connect skipped: {exc}")

    def _on_connect(self, client, _userdata, _flags, reason_code, _properties=None) -> None:
        if reason_code == 0:
            self.connected = True
            client.subscribe(f"{TOPIC_PREFIX}/{self.server_id}/players/+", qos=0)

    def _on_disconnect(self, _client, _userdata, _flags, _rc, _properties=None) -> None:
        self.connected = False

    def _on_message(self, _client, _userdata, msg) -> None:
        parts = msg.topic.split("/")
        if len(parts) < 4:
            return
        pid = parts[-1]
        if pid == self.player_id:
            return
        if not msg.payload:
            self.remote_players.pop(pid, None)
            return
        try:
            d = json.loads(msg.payload.decode("utf-8"))
            self.remote_players[pid] = RemotePlayer(
                player_id=pid,
                gamertag=str(d.get("tag", "Player"))[:24],
                lat=float(d["lat"]),
                lon=float(d["lon"]),
                y=float(d.get("y", 0.0)),
                yaw=float(d.get("yaw", 0.0)),
                pitch=float(d.get("pitch", 0.0)),
                roll=float(d.get("roll", 0.0)),
                kind=str(d.get("kind", "car")),
                vehicle_id=str(d.get("vid", "vesper")),
            )
        except Exception:
            pass

    def publish_state(
        self,
        lat: float,
        lon: float,
        y: float,
        yaw: float,
        pitch: float,
        roll: float,
        kind: str,
        vehicle_id: str,
    ) -> None:
        if not self.connected or self._client is None:
            return
        now = time.monotonic()
        if (now - self._last_pub) < self._min_interval:
            return
        self._last_pub = now
        topic = f"{TOPIC_PREFIX}/{self.server_id}/players/{self.player_id}"
        payload = json.dumps({
            "tag": self.gamertag,
            "lat": round(lat, 7),
            "lon": round(lon, 7),
            "y": round(y, 3),
            "yaw": round(yaw, 4),
            "pitch": round(pitch, 4),
            "roll": round(roll, 4),
            "kind": kind,
            "vid": vehicle_id,
        })
        try:
            self._client.publish(topic, payload=payload, qos=0, retain=False)
        except Exception:
            pass

    def prune_stale(self, timeout_sec: float = 12.0) -> list[RemotePlayer]:
        now = time.monotonic()
        stale = [k for k, v in self.remote_players.items() if (now - v.last_seen) > timeout_sec]
        for k in stale:
            self.remote_players.pop(k, None)
        return list(self.remote_players.values())

    def disconnect(self) -> None:
        if self._client is not None:
            try:
                topic = f"{TOPIC_PREFIX}/{self.server_id}/players/{self.player_id}"
                self._client.publish(topic, payload=b"", qos=0, retain=True)
                self._client.loop_stop()
                self._client.disconnect()
            except Exception:
                pass
            self._client = None
        self.connected = False
        self.remote_players.clear()
