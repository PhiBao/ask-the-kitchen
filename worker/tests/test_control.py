import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from control import (
    NonceCache,
    SingleCallGate,
    body_sha256_hex,
    hmac_hex,
    sign_headers,
    signature_message,
    verify_headers,
)

SECRET = "test-shared-secret-not-a-real-key"
TS = 1798000000
NONCE = "11111111-2222-3333-4444-555555555555"
BODY = json.dumps({"attemptId": "a1", "seq": 1}).encode()


def test_public_vector_matches_typescript():
    # Keep in sync with tests/signature.test.ts.
    assert body_sha256_hex(BODY) == "a9e0934542980c493df0dd82d3db5146a6785619838cb350492dce31cfa6d5bd"
    msg = signature_message(str(TS), NONCE, "POST", "/calls", body_sha256_hex(BODY))
    assert hmac_hex(SECRET, msg) == "b00371baec14faf3a64f42681561a8874cfa38e1f3c8a1528d2b5569d9632983"


def test_sign_and_verify_roundtrip():
    headers = sign_headers(SECRET, "POST", "/calls", BODY, ts=TS, nonce=NONCE)
    assert verify_headers(SECRET, headers, "POST", "/calls", BODY, now=TS + 3) == (True, "ok")


def test_changed_body_path_method_or_time_rejected():
    headers = sign_headers(SECRET, "POST", "/calls", BODY, ts=TS, nonce=NONCE)
    assert verify_headers(SECRET, headers, "POST", "/calls", BODY + b" ", now=TS) == (False, "badSignature")
    assert verify_headers(SECRET, headers, "POST", "/other", BODY, now=TS) == (False, "badSignature")
    assert verify_headers(SECRET, headers, "GET", "/calls", BODY, now=TS) == (False, "badSignature")
    assert verify_headers(SECRET, headers, "POST", "/calls", BODY, now=TS + 31) == (False, "stale")
    assert verify_headers(SECRET, headers, "POST", "/calls", BODY, now=TS - 31) == (False, "stale")


def test_missing_headers_and_unconfigured_secret():
    assert verify_headers(SECRET, {}, "POST", "/calls", BODY, now=TS) == (False, "missing")
    headers = sign_headers(SECRET, "POST", "/calls", BODY, ts=TS, nonce=NONCE)
    assert verify_headers(None, headers, "POST", "/calls", BODY, now=TS) == (False, "unconfigured")
    assert verify_headers("another-secret", headers, "POST", "/calls", BODY, now=TS) == (False, "badSignature")


def test_nonce_replay_is_rejected_then_ages_out():
    clock = [0.0]

    def now():
        return clock[0]

    cache = NonceCache(ttl_s=120.0, clock=now)
    assert cache.check_and_add(NONCE) is True
    assert cache.check_and_add(NONCE) is False
    clock[0] = 121.0
    assert cache.check_and_add(NONCE) is True


def test_single_call_gate_rejects_second_attempt():
    gate = SingleCallGate()
    assert gate.try_acquire("a1") is True
    assert gate.try_acquire("a2") is False
    gate.release("a1")
    assert gate.try_acquire("a2") is True
