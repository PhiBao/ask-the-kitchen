"""HMAC request signing and single-call gating for the worker."""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import time
import uuid
from typing import Mapping


def body_sha256_hex(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()


def signature_message(ts: str, nonce: str, method: str, path: str, body_hash_hex: str) -> str:
    return "\n".join([ts, nonce, method.upper(), path, body_hash_hex])


def hmac_hex(secret: str, message: str) -> str:
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()


def sign_headers(
    secret: str,
    method: str,
    path: str,
    body: bytes,
    *,
    ts: int | None = None,
    nonce: str | None = None,
) -> dict[str, str]:
    ts_s = str(ts if ts is not None else int(time.time()))
    nonce_s = nonce or str(uuid.uuid4())
    message = signature_message(ts_s, nonce_s, method, path, body_sha256_hex(body))
    return {
        "x-atk-time": ts_s,
        "x-atk-nonce": nonce_s,
        "x-atk-signature": hmac_hex(secret, message),
    }


def verify_headers(
    secret: str | None,
    headers: Mapping[str, str],
    method: str,
    path: str,
    body: bytes,
    *,
    now: float | None = None,
    window_s: int = 30,
) -> tuple[bool, str]:
    if not secret:
        return False, "unconfigured"
    lower = {k.lower(): v for k, v in headers.items()}
    ts = lower.get("x-atk-time", "")
    nonce = lower.get("x-atk-nonce", "")
    sig = lower.get("x-atk-signature", "")
    if not ts or not nonce or not sig:
        return False, "missing"
    if not ts.isdigit():
        return False, "malformed"
    import re

    if not re.fullmatch(r"[0-9a-fA-F-]{16,64}", nonce):
        return False, "malformed"
    now_v = now if now is not None else time.time()
    if abs(now_v - int(ts)) > window_s:
        return False, "stale"
    message = signature_message(ts, nonce, method, path, body_sha256_hex(body))
    expected = hmac_hex(secret, message)
    if not hmac.compare_digest(expected, sig.lower()):
        return False, "badSignature"
    return True, "ok"


class NonceCache:
    """In-memory nonce replay guard (2 minute window)."""

    def __init__(self, ttl_s: float = 120.0, clock=time.monotonic):
        self.ttl_s = ttl_s
        self._clock = clock
        self._seen: dict[str, float] = {}

    def _prune(self) -> None:
        now = self._clock()
        for key in [k for k, exp in self._seen.items() if exp <= now]:
            del self._seen[key]

    def check_and_add(self, nonce: str) -> bool:
        self._prune()
        if nonce in self._seen:
            return False
        self._seen[nonce] = self._clock() + self.ttl_s
        return True


class SingleCallGate:
    """One in-flight call; busy rejects a second job."""

    def __init__(self) -> None:
        self.current: str | None = None

    def try_acquire(self, attempt_id: str) -> bool:
        if self.current is not None:
            return False
        self.current = attempt_id
        return True

    def release(self, attempt_id: str) -> None:
        if self.current == attempt_id:
            self.current = None


def worker_secret() -> str | None:
    value = os.environ.get("WORKER_SHARED_SECRET", "").strip()
    return value if len(value) >= 16 else None


def new_nonce() -> str:
    return str(uuid.uuid4()) if secrets else ""
