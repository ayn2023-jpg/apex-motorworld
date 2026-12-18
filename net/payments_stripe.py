"""Local HTTP callback listener (127.0.0.1:8765), Stripe $5.00 Checkout, and hidden dev unlock."""

from __future__ import annotations

import hashlib
import hmac
import html
import os
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse
import requests

_DEV_DIGEST = "992587eacccb848c28dc2fda98d221d6bc796d8313e853fed0196f49836f94f7"


def verify_dev_code(code: str) -> bool:
    """Verify developer unlock code via env var or constant-time digest check."""
    candidate = code.strip()
    if not candidate:
        return False
    env_code = os.environ.get("DEV_UNLOCK_CODE", "").strip()
    if env_code:
        return hmac.compare_digest(candidate, env_code)
    digest = hashlib.sha256(candidate.encode("utf-8")).hexdigest()
    return hmac.compare_digest(digest, _DEV_DIGEST)


class ProCheckoutManager:
    """Manages $5.00 Stripe Checkout (unit_amount=500) and localhost:8765 callback verification."""

    def __init__(self, on_unlock) -> None:
        self.on_unlock = on_unlock
        self.status_message = ""
        self._server: HTTPServer | None = None
        self._thread: threading.Thread | None = None

    def ensure_callback_server(self) -> None:
        if self._server is not None:
            return
        manager = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args) -> None:
                return

            def do_GET(self) -> None:
                parsed = urlparse(self.path)
                params = parse_qs(parsed.query)
                if "dev" in params and verify_dev_code(params["dev"][0]):
                    manager.on_unlock()
                    manager.status_message = "Developer Pro mode unlocked (4K Ultra + 1000 FPS)."
                    self._send_html("GT 1:1 Pro Unlocked", "Developer mode active. Return to the GT 1:1 window.")
                    return

                if parsed.path == "/success":
                    session_id = params.get("session_id", [""])[0]
                    if manager.verify_stripe_session(session_id):
                        manager.on_unlock()
                        manager.status_message = "Pro Bundle unlocked! 4K Ultra + 1000 FPS enabled."
                        self._send_html("Payment Verified", "GT 1:1 Pro Bundle is unlocked! You may close this tab.")
                    else:
                        self._send_html("Verification Pending", "Could not confirm payment status yet.")
                    return

                self._send_html("GT 1:1 Checkout", "Checkout canceled. You can return to GT 1:1 anytime.")

            def _send_html(self, title: str, msg: str) -> None:
                body = (
                    f"<!doctype html><html><body style='font-family:sans-serif;background:#101418;color:#eef2f6;padding:40px'>"
                    f"<h2>{html.escape(title)}</h2><p>{html.escape(msg)}</p></body></html>"
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        try:
            self._server = HTTPServer(("127.0.0.1", 8765), Handler)
            self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
            self._thread.start()
        except Exception as exc:
            self.status_message = f"Callback server unavailable: {exc}"

    def start_checkout(self) -> None:
        self.ensure_callback_server()
        stripe_key = os.environ.get("STRIPE_SECRET_KEY", "").strip()
        api_url = os.environ.get("GT_NATIVE_CHECKOUT_API", "").strip()
        if stripe_key.startswith("sk_"):
            try:
                import stripe  # type: ignore

                stripe.api_key = stripe_key
                session = stripe.checkout.Session.create(
                    mode="payment",
                    line_items=[{
                        "price_data": {
                            "currency": "usd",
                            "unit_amount": 500,
                            "product_data": {"name": "GT 1:1 Pro Bundle — 4K Ultra + 1000 FPS Mode"},
                        },
                        "quantity": 1,
                    }],
                    success_url="http://127.0.0.1:8765/success?session_id={CHECKOUT_SESSION_ID}",
                    cancel_url="http://127.0.0.1:8765/cancel",
                )
                self.status_message = "Stripe Checkout opened in browser."
                webbrowser.open(session.url)
                return
            except Exception as exc:
                self.status_message = f"Stripe error: {exc}"
                return

        if api_url:
            try:
                resp = requests.post(
                    f"{api_url.rstrip('/')}/create-checkout-session",
                    json={"return_url": "http://127.0.0.1:8765/success?session_id={CHECKOUT_SESSION_ID}"},
                    timeout=6.0,
                )
                if resp.ok and resp.json().get("url"):
                    webbrowser.open(resp.json()["url"])
                    self.status_message = "Checkout opened in browser."
                    return
            except Exception as exc:
                self.status_message = f"Checkout API error: {exc}"
                return

        self.status_message = "Set STRIPE_SECRET_KEY or GT_NATIVE_CHECKOUT_API in .env to enable live $5.00 Checkout."

    def verify_stripe_session(self, session_id: str) -> bool:
        if not session_id:
            return False
        stripe_key = os.environ.get("STRIPE_SECRET_KEY", "").strip()
        if stripe_key.startswith("sk_"):
            try:
                import stripe  # type: ignore

                stripe.api_key = stripe_key
                sess = stripe.checkout.Session.retrieve(session_id)
                return getattr(sess, "payment_status", "") == "paid"
            except Exception:
                return False
        api_url = os.environ.get("GT_NATIVE_CHECKOUT_API", "").strip()
        if api_url:
            try:
                resp = requests.get(f"{api_url.rstrip('/')}/verify-session", params={"session_id": session_id}, timeout=5.0)
                return resp.ok and bool(resp.json().get("paid"))
            except Exception:
                return False
        return False

    def shutdown(self) -> None:
        if self._server is not None:
            try:
                self._server.shutdown()
                self._server.server_close()
            except Exception:
                pass
            self._server = None
