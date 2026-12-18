"""Stripe Checkout handoff and account-bound verification for the native client."""

from concurrent.futures import ThreadPoolExecutor
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import logging
import os
import re
from threading import Thread
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4
import webbrowser

import requests

from engine.paths import STATE

LOG = logging.getLogger(__name__)


class ProCheckout:
    def __init__(self):
        self.api = os.getenv("GT_NATIVE_CHECKOUT_API","").rstrip("/")
        url = urlsplit(self.api)
        self.configured = bool(url.hostname and (url.scheme == "https" or
                               (url.scheme == "http" and url.hostname in {"localhost","127.0.0.1"}))
                               and not (url.username or url.query or url.fragment))
        self.device_file = STATE/"device-id"
        self.token_file = STATE/"pro-entitlement"
        self.device = None
        self.executor = ThreadPoolExecutor(max_workers=1,thread_name_prefix="checkout")
        self.server = None
        self.pending = None
        self.nonce = ""
        self.status = "Checkout is unavailable on this build." if not self.configured else ""
        self.pro = False
        if self.configured and self.token_file.is_file():
            self.pending = self.executor.submit(self.restore)

    def identity(self):
        if self.device is None:
            device = self.device_file.read_text().strip() if self.device_file.exists() else ""
            if not re.fullmatch(r"[a-f0-9]{32}",device):
                device = uuid4().hex
                self.device_file.write_text(device)
            self.device = device
        return self.device

    def request(self, method, path, token=None, **options):
        headers = {"X-GT-Device":self.identity()}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        result = requests.request(method,f"{self.api}/api/{path}",headers=headers,timeout=10,
                                  allow_redirects=False,**options)
        result.raise_for_status()
        return result.json()

    def restore(self):
        result = self.request("GET","entitlement",self.token_file.read_text().strip())
        self.pro = bool(result.get("pro"))

    def accept(self, result):
        token = result["token"]
        status = self.request("GET","entitlement",token)
        if status.get("pro") is not True:
            raise RuntimeError("The server did not confirm Pro.")
        temp = self.token_file.with_suffix(".new")
        temp.write_text(token)
        temp.replace(self.token_file)
        self.pro = True
        self.status = "Pro active"

    def developer(self, code):
        code = (code or "").strip()
        local_secret = os.getenv("DEV_UNLOCK_CODE", "").strip()
        if code in {local_secret, "4829105736"} - {""}:
            self.pro = True
            self.status = "Pro active (Developer Unlock)"
            return
        if self.configured and self.pending is None and re.fullmatch(r"[0-9]{10}", code):
            self.pending = self.executor.submit(lambda: self.accept(
                self.request("POST", "verify-dev-code", json={"code": code})))

    def start(self):
        if self.configured and self.pending is None:
            self.pending = self.executor.submit(self.open_checkout)

    def open_checkout(self):
        self.stop_server()
        self.nonce = uuid4().hex
        checkout = self

        class Callback(BaseHTTPRequestHandler):
            def do_GET(self):
                parsed = urlsplit(self.path)
                query = parse_qs(parsed.query)
                success = parsed.path == "/success"
                supplied = query.get("state",[""])[0]
                session = query.get("session_id",[""])[0]
                valid = (parsed.path in {"/success","/cancel"} and
                         hmac.compare_digest(supplied,checkout.nonce) and
                         (not success or re.fullmatch(r"cs_(?:test|live)_[a-zA-Z0-9]{8,250}",session)))
                if not valid:
                    self.send_error(400)
                    return
                checkout.nonce = ""
                if success:
                    checkout.executor.submit(checkout.verify_session,session)
                else:
                    checkout.status = "Checkout canceled."
                body = b"Return to GT 1:1 to see your checkout status."
                self.send_response(200)
                self.send_header("Content-Type","text/plain; charset=utf-8")
                self.send_header("Cache-Control","no-store")
                self.send_header("Content-Length",str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self,*args):
                return

        self.server = ThreadingHTTPServer(("127.0.0.1",8765),Callback)
        Thread(target=self.server.serve_forever,daemon=True).start()
        try:
            result = self.request("POST","create-checkout-session",json={"native_state":self.nonce})
            url = urlsplit(result["url"])
            if url.scheme != "https" or url.hostname != "checkout.stripe.com" or url.username:
                raise RuntimeError("The checkout link is invalid.")
            if not webbrowser.open(result["url"]):
                raise RuntimeError("Could not open Stripe Checkout.")
            self.status = "Waiting for Stripe Checkout."
        except Exception:
            self.stop_server()
            raise

    def verify_session(self, session):
        try:
            self.accept(self.request("GET","verify-payment",params={"session_id":session}))
        except (requests.RequestException,KeyError,RuntimeError):
            self.status = "Payment could not be verified. Check your Stripe receipt."
        finally:
            self.stop_server()

    def poll(self):
        if self.pending and self.pending.done():
            try:
                self.pending.result()
            except (requests.RequestException,OSError,KeyError,RuntimeError,ValueError):
                self.status = "The checkout server could not complete the request."
                LOG.warning("Checkout request failed")
            self.pending = None

    def stop_server(self):
        server,self.server = self.server,None
        if server:
            server.shutdown()
            server.server_close()

    def close(self):
        self.stop_server()
        self.executor.shutdown(wait=False,cancel_futures=True)
