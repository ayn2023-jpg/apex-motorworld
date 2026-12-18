"""Grand Touring 1:1 local game host, tile API, Checkout, and WebSocket rooms."""

import argparse
import asyncio
import base64
from collections import defaultdict, deque
from contextlib import asynccontextmanager, suppress
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
from threading import Lock
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from uuid import uuid4

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, FiniteFloat, ValidationError
import stripe
import uvicorn

from world_tiles import PROVIDERS, ROOT, SUFFIX, ZOOM, bake, tile
from world_assets import NAMES as PRO_MAPS, PRO_ASSETS, get_pro_assets

load_dotenv(ROOT / ".env")
DIST = ROOT / "dist"
RETURN_URL = os.getenv("GT_WEB_URL", "http://127.0.0.1:8000/")
parsed_return = urlsplit(RETURN_URL)
ORIGINS = {f"{parsed_return.scheme}://{parsed_return.netloc}", "http://localhost:8000", "http://127.0.0.1:8000"}
ORIGINS.update(filter(None, map(str.strip, os.getenv("GT_WEB_ORIGINS", "").split(","))))
PRODUCT = "gt11-pro-v1"
COST = 500
secret = os.getenv("GT_ENTITLEMENT_SECRET", "").encode()
stripe_key = os.getenv("STRIPE_SECRET_KEY", "")
DEV_CODE = os.getenv("DEV_UNLOCK_CODE", "")
ROOM_LIMIT = 24
ROOMS = {}
WINDOWS = defaultdict(deque)
LIMIT_LOCK = Lock()
TILES = asyncio.Semaphore(4)


def configured():
    return len(secret) >= 32


def checkout_configured():
    return configured() and stripe_key.startswith(("sk_", "rk_")) and (
        parsed_return.scheme == "https" or parsed_return.scheme == "http" and
        parsed_return.hostname in {"localhost", "127.0.0.1"}
    ) and not (parsed_return.query or parsed_return.fragment or parsed_return.username)


def rate_limit(request, action, count, seconds):
    key = (request.client.host if request.client else "local", action)
    now = time.monotonic()
    with LIMIT_LOCK:
        if len(WINDOWS) > 1024:
            for old in [k for k, window in WINDOWS.items() if not window or now - window[-1] > 900]:
                del WINDOWS[old]
        if key not in WINDOWS and len(WINDOWS) >= 4096:
            raise HTTPException(429, "Please try again shortly.")
        window = WINDOWS[key]
        while window and now - window[0] >= seconds:
            window.popleft()
        if len(window) >= count:
            raise HTTPException(429, "Please try again shortly.")
        window.append(now)


def device_id(raw):
    if not re.fullmatch(r"[a-f0-9]{32}", raw or ""):
        raise HTTPException(400, "A valid game device is required.")
    return raw


def b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def entitlement(device, source):
    lifetime = 30 * 86400 if source == "developer" else 10 * 365 * 86400
    payload = b64(json.dumps({"device": device, "scope": PRODUCT, "expiry": int(time.time()) + lifetime},
                             separators=(",", ":")).encode())
    return {"token": payload + "." + b64(hmac.digest(secret, payload.encode(), "sha256"))}


@asynccontextmanager
async def lifespan(_app):
    yield
    ROOMS.clear()


app = FastAPI(title="Grand Touring 1:1 World", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=sorted(ORIGINS), allow_methods=["GET", "POST"],
                   allow_headers=["Authorization", "Content-Type", "X-GT-Device"],
                   expose_headers=["Content-Type"])


@app.get("/api/status")
def status():
    return {"world": True, "multiplayer": True, "checkout": checkout_configured(),
            "spatial": any(os.getenv(name) for name in PROVIDERS.values())}


@app.get("/api/tiles/{kind}/{z}/{x}/{y}")
async def world_tile(kind: str, z: int, x: int, y: int):
    zooms = {8, 10, ZOOM} if kind == "elevation" else {ZOOM}
    if kind not in SUFFIX or z not in zooms or not (0 <= x < 2**z and 0 <= y < 2**z):
        raise HTTPException(404, "Unknown world tile")
    async with TILES:
        try:
            path = await asyncio.to_thread(tile, kind, z, x, y)
        except (HTTPError, URLError, OSError, ValueError) as error:
            raise HTTPException(503, "Tile source temporarily unavailable") from error
        except Exception as error:
            raise HTTPException(503, "Spatial tile processing failed") from error
    content_type = {"vector": "application/gzip", "elevation": "image/png", "features": "application/json"}[kind]
    return FileResponse(path, media_type=content_type, headers={"Cache-Control": "public, max-age=3600"})


class CheckoutStart(BaseModel):
    native_state: str = Field(pattern=r"^[a-f0-9]{32}$")


@app.post("/api/create-checkout-session")
def start_checkout(request: Request, x_gt_device: str = Header(default=""), body: CheckoutStart | None = None):
    if not checkout_configured():
        raise HTTPException(503, "Checkout is unavailable on this server.")
    device = device_id(x_gt_device)
    rate_limit(request, "checkout", 8, 300)
    success_url = RETURN_URL + "?session_id={CHECKOUT_SESSION_ID}"
    cancel_url = RETURN_URL
    if body is not None:
        callback = "http://127.0.0.1:8765"
        success_url = callback + "/success?session_id={CHECKOUT_SESSION_ID}&state=" + body.native_state
        cancel_url = callback + "/cancel?state=" + body.native_state
    try:
        session = stripe.StripeClient(stripe_key).v1.checkout.sessions.create({
            "mode": "payment", "payment_method_types": ["card"],
            "success_url": success_url,
            "cancel_url": cancel_url,
            "client_reference_id": device, "metadata": {"product": PRODUCT},
            "line_items": [{"quantity": 1, "price_data": {
                "currency": "usd", "unit_amount": COST, "product_data": {"name": "Grand Touring 1:1 Pro"},
            }}],
        })
    except stripe.StripeError as error:
        raise HTTPException(502, "Checkout could not be created.") from error
    return {"url": session.url}


@app.get("/api/verify-payment")
def verify_payment(request: Request, session_id: str, x_gt_device: str = Header(default="")):
    if not checkout_configured():
        raise HTTPException(503, "Checkout is unavailable on this server.")
    device = device_id(x_gt_device)
    rate_limit(request, "verify", 20, 300)
    if not re.fullmatch(r"cs_(?:test|live)_[a-zA-Z0-9]{8,250}", session_id):
        raise HTTPException(400, "Invalid Checkout session.")
    try:
        session = stripe.StripeClient(stripe_key).v1.checkout.sessions.retrieve(session_id)
    except stripe.StripeError as error:
        raise HTTPException(404, "Checkout session unavailable.") from error
    if (session.payment_status, session.mode, session.amount_total, session.currency, (session.metadata or {}).get("product")) != (
        "paid", "payment", COST, "usd", PRODUCT
    ) or not hmac.compare_digest(session.client_reference_id or "", device):
        raise HTTPException(403, "Payment could not be verified for this device.")
    return entitlement(device, "payment")


class Code(BaseModel):
    code: str = Field(max_length=10)


@app.post("/api/verify-dev-code")
def verify_developer(request: Request, body: Code, x_gt_device: str = Header(default="")):
    if not configured() or not re.fullmatch(r"[0-9]{10}", DEV_CODE):
        raise HTTPException(404, "Developer unlock is unavailable.")
    device = device_id(x_gt_device)
    rate_limit(request, "code", 4, 900)
    if not hmac.compare_digest(body.code.encode(), DEV_CODE.encode()):
        raise HTTPException(403, "Code not accepted.")
    return entitlement(device, "developer")


@app.get("/api/entitlement")
def verify_entitlement(authorization: str = Header(default=""), x_gt_device: str = Header(default="")):
    device = device_id(x_gt_device)
    if not configured() or not authorization.startswith("Bearer ") or len(authorization) > 640:
        raise HTTPException(401, "Pro entitlement required.")
    try:
        payload, proof = authorization[7:].split(".")
        if not hmac.compare_digest(proof, b64(hmac.digest(secret, payload.encode(), "sha256"))):
            raise ValueError
        claim = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        if claim["scope"] != PRODUCT or claim["device"] != device or claim["expiry"] < time.time():
            raise ValueError
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(401, "Pro entitlement required.") from error
    return {"pro": True}


@app.get("/api/pro-assets/{name}")
def pro_asset(name: str, authorization: str = Header(default=""), x_gt_device: str = Header(default="")):
    verify_entitlement(authorization, x_gt_device)
    if name not in PRO_MAPS or not (PRO_ASSETS / name).is_file():
        raise HTTPException(404, "Pro texture unavailable.")
    return FileResponse(PRO_ASSETS / name, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=1800"})


class Pose(BaseModel):
    lat: FiniteFloat = Field(ge=-85.05113, le=85.05113)
    lon: FiniteFloat = Field(ge=-180, le=180)
    altitude: FiniteFloat = Field(ge=-500, le=30000)
    quaternion: tuple[FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat]
    velocity: tuple[FiniteFloat, FiniteFloat, FiniteFloat]
    vehicleType: str = Field(pattern=r"^(car|plane|boat)$")
    name: str = Field(max_length=24, default="Driver")
    weather: str = Field(max_length=24, default="")
    timeOfDay: str = Field(max_length=16, default="")


async def broadcast(socket, room, client):
    while True:
        now = time.monotonic()
        peers = [dict(pose, id=key) for key, (pose, seen) in room.items()
                 if key != client and pose and now - seen < 8]
        await asyncio.wait_for(socket.send_json({"players": peers}), 2)
        await asyncio.sleep(.05)


@app.websocket("/ws/multiplayer/{room_id}")
async def multiplayer(socket: WebSocket, room_id: str):
    origin = socket.headers.get("origin")
    host = socket.headers.get("host")
    forwarded_scheme = "https" if socket.url.scheme == "wss" else "http"
    if origin and origin not in ORIGINS and origin != f"{forwarded_scheme}://{host}":
        await socket.close(code=1008)
        return
    if not re.fullmatch(r"[a-zA-Z0-9-]{1,32}", room_id) or room_id not in ROOMS and len(ROOMS) >= 128:
        await socket.close(code=1008)
        return
    room = ROOMS.setdefault(room_id, {})
    if len(room) >= ROOM_LIMIT:
        await socket.close(code=1008)
        return
    client = uuid4().hex[:16]
    room[client] = (None, time.monotonic())
    sender = None
    try:
        await socket.accept()
        sender = asyncio.create_task(broadcast(socket, room, client))
        last = 0
        while True:
            raw = await asyncio.wait_for(socket.receive_text(), 25)
            now = time.monotonic()
            if len(raw) > 1536:
                await socket.close(code=1009)
                return
            if now - last < .035:
                continue
            last = now
            try:
                pose = Pose.model_validate_json(raw)
            except ValidationError:
                continue
            length = sum(v * v for v in pose.quaternion) ** .5
            if not .6 <= length <= 1.4 or any(abs(v) > 1200 for v in pose.velocity):
                continue
            pose.quaternion = tuple(v / length for v in pose.quaternion)
            room[client] = (pose.model_dump(), now)
    except (WebSocketDisconnect, TimeoutError):
        pass
    finally:
        if sender is not None:
            sender.cancel()
            with suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError, TimeoutError):
                await sender
        room.pop(client, None)
        if not room:
            ROOMS.pop(room_id, None)


@app.get("/")
def game_home():
    from fastapi.responses import RedirectResponse
    return RedirectResponse("https://ayn2023-jpg.github.io/apex-motorworld/")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bake-demo", action="store_true")
    parser.add_argument("--fetch-pro-assets", action="store_true")
    parser.add_argument("--output", type=Path, default=DIST / "demo_tiles")
    parser.add_argument("--radius", type=int, choices=(0, 1, 2), default=1)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if args.bake_demo:
        bake(args.output, args.radius)
    elif args.fetch_pro_assets:
        get_pro_assets()
    else:
        uvicorn.run(app, host=args.host, port=args.port, ws_max_size=4096, ws_ping_interval=12)
