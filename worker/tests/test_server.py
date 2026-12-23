import json
import os
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

os.environ["WORKER_SHARED_SECRET"] = "test-shared-secret-not-a-real-key"

from fastapi.testclient import TestClient

import control
import server

SECRET = "test-shared-secret-not-a-real-key"


def _attempt():
    return {
        "attemptId": "attempt-" + uuid.uuid4().hex[:12],
        "questions": [{"id": "q1-ingredients", "text": "Does it contain peanut?"}],
        "slotExpiry": 0,
    }


def _signed_post(client, path, body_bytes, *, ts=None, nonce=None):
    headers = control.sign_headers(SECRET, "POST", path, body_bytes, ts=ts, nonce=nonce or str(uuid.uuid4()))
    headers["Content-Type"] = "application/json"
    return client.post(path, content=body_bytes, headers=headers)


def test_health_and_unsigned_rejected():
    client = TestClient(server.app)
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["ok"] is True
    body = json.dumps(_attempt()).encode()
    r2 = client.post("/calls", content=body, headers={"Content-Type": "application/json"})
    assert r2.status_code == 401 and r2.json()["error"] == "missing"


def test_signed_call_accepted_and_runner_invoked(monkeypatch):
    ran = []

    async def fake_run(attempt):
        ran.append(attempt["attemptId"])

    monkeypatch.setattr(server, "run_call", fake_run)
    client = TestClient(server.app)
    body = json.dumps(_attempt()).encode()
    r = _signed_post(client, "/calls", body)
    assert r.status_code == 202 and r.json() == {"ok": True, "accepted": True}
    assert len(ran) == 1
    assert server.gate.current is None


def test_replayed_nonce_rejected(monkeypatch):
    async def fake_run(attempt):
        return None

    monkeypatch.setattr(server, "run_call", fake_run)
    client = TestClient(server.app)
    body = json.dumps(_attempt()).encode()
    nonce = str(uuid.uuid4())
    assert _signed_post(client, "/calls", body, nonce=nonce).status_code == 202
    r2 = _signed_post(client, "/calls", body, nonce=nonce)
    assert r2.status_code == 401 and r2.json()["error"] == "replay"


def test_busy_gate_rejects_second_call(monkeypatch):
    ran = []

    async def fake_run(attempt):
        ran.append(attempt["attemptId"])

    monkeypatch.setattr(server, "run_call", fake_run)
    client = TestClient(server.app)
    assert server.gate.try_acquire("held-attempt")
    try:
        body = json.dumps(_attempt()).encode()
        r = _signed_post(client, "/calls", body)
        assert r.status_code == 409 and r.json()["error"] == "busy"
        assert ran == []
    finally:
        server.gate.release("held-attempt")


def test_invalid_body_and_tampered_body(monkeypatch):
    async def fake_run(attempt):
        return None

    monkeypatch.setattr(server, "run_call", fake_run)
    client = TestClient(server.app)
    bad = json.dumps({"attemptId": "x", "questions": [], "slotExpiry": 0}).encode()
    assert _signed_post(client, "/calls", bad).status_code == 400

    good = json.dumps(_attempt()).encode()
    headers = control.sign_headers(SECRET, "POST", "/calls", good, nonce=str(uuid.uuid4()))
    headers["Content-Type"] = "application/json"
    tampered = good.replace(b"Does", b"Doesn")
    r = client.post("/calls", content=tampered, headers=headers)
    assert r.status_code == 401 and r.json()["error"] == "badSignature"


def test_failed_runner_releases_gate(monkeypatch):
    async def failing_run(attempt):
        raise RuntimeError("boom")

    async def fake_emit(attempt_id, seq, kind, payload):
        return None

    monkeypatch.setattr(server, "run_call", failing_run)
    monkeypatch.setattr(server, "_emit_raw", fake_emit)
    client = TestClient(server.app)
    body = json.dumps(_attempt()).encode()
    r = _signed_post(client, "/calls", body)
    assert r.status_code == 202
    assert server.gate.current is None
