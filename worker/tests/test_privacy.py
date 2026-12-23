import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from server import sanitize_sentry_event

CANARY = "CANARY_TRANSCRIPT_peanut_secret_+15550100"


def test_sentry_event_keeps_only_allowlisted_fields_and_strips_canary():
    event = {
        "event_id": "abc123",
        "timestamp": 123.4,
        "level": "fatal",
        "message": f"failed to call {CANARY}",
        "transaction": f"/check/{CANARY}",
        "request": {"url": f"https://example.test/?token={CANARY}", "data": CANARY, "headers": {"Authorization": CANARY}},
        "user": {"email": "someone@example.test", "ip_address": "203.0.113.10"},
        "server_name": "worker-1",
        "modules": {"secret": CANARY},
        "breadcrumbs": [{"message": CANARY, "data": {"body": CANARY}}],
        "contexts": {"trace": {"description": CANARY}},
        "tags": {"error_code": "run_call_failed", "stage": "call", "build": "abc", "transcript": CANARY, "phone": CANARY},
        "extra": {"error_code": "run_call_failed", "stage": "call", "duration_ms": 123.9, "transcript": CANARY, "url": CANARY},
        "exception": {"values": [{"type": "RuntimeError", "value": CANARY, "stacktrace": {"frames": [{"vars": {"secret": CANARY}}]}}]},
        "event_id": "abc123",
        "timestamp": "2026-12-23T07:50:00Z",
    }
    clean = sanitize_sentry_event(event, {"exc_info": (None, None, None)})
    assert clean == {
        "level": "error",
        "platform": "python",
        "tags": {"error_code": "run_call_failed", "stage": "call", "build": "abc"},
        "extra": {"error_code": "run_call_failed", "stage": "call", "duration_ms": 123},
        "exception": {"values": [{"type": "RuntimeError", "value": "error_code=run_call_failed"}]},
        "event_id": "abc123",
        "timestamp": "2026-12-23T07:50:00Z",
    }
    assert CANARY not in str(clean)


def test_sentry_event_without_exception_drops_message_and_unknown_fields():
    clean = sanitize_sentry_event({"message": CANARY, "extra": {"note": CANARY}, "tags": {"x": CANARY}})
    assert clean == {"level": "error", "platform": "python", "tags": {}, "extra": {}}
    assert CANARY not in str(clean)


def test_twiml_bridge_fails_closed_without_the_private_key(monkeypatch):
    import asyncio
    from server import twiml_forward

    monkeypatch.setenv("TWILIO_FORWARD_TO", "+12025550100")
    monkeypatch.delenv("TWIML_FORWARD_KEY", raising=False)
    assert asyncio.run(twiml_forward(key="anything")).status_code == 404

    monkeypatch.setenv("TWIML_FORWARD_KEY", "test-bridge-key")
    assert asyncio.run(twiml_forward(key="")).status_code == 404
    assert asyncio.run(twiml_forward(key="wrong")).status_code == 404
    ok = asyncio.run(twiml_forward(key="test-bridge-key"))
    assert ok.status_code == 200
    assert "12025550100" in ok.body.decode()
    assert ok.headers.get("cache-control") == "no-store"
