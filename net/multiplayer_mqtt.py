"""Opt-in game telemetry over MQTT TLS WebSockets."""

from dataclasses import dataclass
import json
import math
import re
from threading import Lock
from time import monotonic, time
from uuid import uuid4

import paho.mqtt.client as mqtt
from engine.background import service_workers

SERVERS = ("US-MIDWEST","US-EAST","US-WEST","GLOBAL-USA")


@dataclass(frozen=True)
class Player:
    model: str
    kind: str
    lat: float
    lon: float
    y: float
    yaw: float
    speed: float
    sequence: int
    received: float


class Lobby:
    def __init__(self,catalog):
        self.allowed = {kind:{item["id"] for item in rows} for kind,rows in catalog.items()}
        self.lock = Lock()
        self.client = None
        self.room = ""
        self.topic = ""
        self.peers = {}
        self.next_send = 0.
        self.seq = 0
        self.identifier = uuid4().hex[:20]

    def join(self, room):
        if room not in SERVERS and not re.fullmatch(r"ROOM-[A-Z0-9]{6,20}",room):
            raise ValueError("Use a room code with 6 to 20 letters or digits.")
        self.leave()
        self.identifier = uuid4().hex[:20]
        self.room = room
        self.topic = f"gt1to1_v1/lobby/{room}/players"
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,client_id=self.identifier,transport="websockets")
        client.tls_set()
        client.ws_set_options(path="/mqtt")
        client.will_set(f"{self.topic}/{self.identifier}",b"",qos=0,retain=True)
        client.on_connect = self.connected
        client.on_message = self.receive
        client.reconnect_delay_set(2,30)
        self.client = client
        client.connect_async("broker.emqx.io",8084,keepalive=15)
        client.loop_start()

    def connected(self, client, _data, _flags, reason, _props):
        if client is self.client and not reason.is_failure:
            client.subscribe(f"{self.topic}/+",qos=0)

    def receive(self, client, _data, message):
        if client is not self.client:
            return
        identity = message.topic.rsplit("/",1)[-1]
        if identity == self.identifier or not re.fullmatch(r"[a-f0-9]{20}",identity):
            return
        if not message.payload:
            with self.lock:
                self.peers.pop(identity,None)
            return
        if len(message.payload)>512:
            return
        try:
            v = json.loads(message.payload)
            kind,model = v["kind"],v["model"]
            lat,lon,y,yaw,speed = (float(v[key]) for key in ("lat","lon","y","yaw","speed"))
            stamp=float(v["time"])
            seq=int(v["seq"])
            if (model not in self.allowed.get(kind,()) or not all(map(math.isfinite,(lat,lon,y,yaw,speed,stamp)))
                    or not (-85<=lat<=85 and -180<=lon<=180 and -1000<=y<=1000000)
                    or abs(yaw)>100 or abs(speed)>11000 or abs(time()-stamp)>30):
                return
        except (KeyError,ValueError,TypeError,OverflowError):
            return
        with self.lock:
            old=self.peers.get(identity)
            if (old is None and len(self.peers)<32) or (old is not None and seq>old.sequence):
                self.peers[identity]=Player(model,kind,lat,lon,y,yaw,speed,seq,monotonic())

    def send(self, kind,model,lat,lon,y,yaw,speed):
        now = monotonic()
        if self.client is None or not self.client.is_connected() or now < self.next_send:
            return
        self.next_send = now + 1/15
        self.seq += 1
        payload=dict(kind=kind,model=model,lat=lat,lon=lon,y=y,yaw=yaw,speed=speed,seq=self.seq,time=time())
        self.client.publish(f"{self.topic}/{self.identifier}",json.dumps(payload,separators=(",",":")),
                            qos=0,retain=True)

    def players(self):
        now = monotonic()
        with self.lock:
            self.peers = {key:value for key,value in self.peers.items() if now-value.received<8.}
            return dict(self.peers)

    def leave(self):
        client,self.client = self.client,None
        if client is not None:
            service_workers.submit(self.disconnect,client,f"{self.topic}/{self.identifier}")
        self.room = ""
        with self.lock:
            self.peers.clear()

    @staticmethod
    def disconnect(client, topic):
        try:
            if client.is_connected():
                client.publish(topic,b"",qos=0,retain=True).wait_for_publish(.2)
        finally:
            client.disconnect()
            client.loop_stop()
