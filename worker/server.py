"""Worker control server: receives signed call requests, runs one call at a time.

No access logs, no OpenAPI docs, fail closed on missing secret. Real carrier
dialing only happens through `dial_and_wait_consent` after a signed `/calls`
request that the Convex backend itself only sends after founder-enabled pilot
gates.
"""
from __future__ import annotations

import json
import os
from typing import Any

from fastapi import BackgroundTasks, FastAPI, Request
from fastapi.responses import JSONResponse, Response

import control
from transport import ConsentDecision, dial_and_wait_consent, run_live_interview

MAX_BODY_BYTES = 64 * 1024

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
nonces = control.NonceCache()
gate = control.SingleCallGate()


def _json(status: int, payload: dict[str, Any]) -> JSONResponse:
    return JSONResponse(status_code=status, content=payload)


def _validate_attempt(payload: Any) -> dict[str, Any] | None:
    if not isinstance(payload, dict):
        return None
    attempt_id = payload.get("attemptId")
    questions = payload.get("questions")
    slot_expiry = payload.get("slotExpiry")
    if not isinstance(attempt_id, str) or not (8 <= len(attempt_id) <= 64):
        return None
    if not isinstance(questions, list) or not (1 <= len(questions) <= 6):
        return None
    clean = []
    for q in questions:
        if not isinstance(q, dict):
            return None
        qid, text = q.get("id"), q.get("text")
        if not isinstance(qid, str) or not isinstance(text, str) or not qid or len(text) > 400:
            return None
        clean.append({"id": qid, "text": text})
    if not isinstance(slot_expiry, (int, float)):
        return None
    return {"attemptId": attempt_id, "questions": clean, "slotExpiry": int(slot_expiry)}


@app.get("/twiml/forward")
async def twiml_forward() -> Response:
    """Validation-only TwiML bridge: forwards to the founder's own phone.

    Used solely for technical rehearsals; not a product dependency. Fails
    closed if no valid forwarding number is configured.
    """
    import re
    from xml.sax.saxutils import escape

    target = os.environ.get("TWILIO_FORWARD_TO", "").strip()
    if not re.fullmatch(r"\+\d{8,15}", target):
        return Response(status_code=503)
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<Response><Dial timeout="25">' + escape(target) + "</Dial></Response>"
    )
    return Response(content=xml, media_type="application/xml", headers={"Cache-Control": "no-store"})


@app.get("/health")
async def health() -> JSONResponse:
    return _json(200, {"ok": True, "busy": gate.current is not None})


@app.post("/calls")
async def accept_call(request: Request, background: BackgroundTasks) -> JSONResponse:
    secret = control.worker_secret()
    raw = await request.body()
    if len(raw) > MAX_BODY_BYTES:
        return _json(413, {"ok": False, "error": "tooLarge"})
    ok, reason = control.verify_headers(secret, request.headers, "POST", "/calls", raw)
    if not ok:
        return _json(401, {"ok": False, "error": reason})
    nonce = request.headers.get("x-atk-nonce", "")
    if not nonces.check_and_add(nonce):
        return _json(401, {"ok": False, "error": "replay"})
    try:
        payload = json.loads(raw.decode("utf-8"))
    except Exception:
        return _json(400, {"ok": False, "error": "badJson"})
    attempt = _validate_attempt(payload)
    if attempt is None:
        return _json(400, {"ok": False, "error": "invalid"})
    if not gate.try_acquire(attempt["attemptId"]):
        return _json(409, {"ok": False, "error": "busy"})
    background.add_task(_run_call_safe, attempt)
    return _json(202, {"ok": True, "accepted": True})


async def _run_call_safe(attempt: dict[str, Any]) -> None:
    try:
        await run_call(attempt)
    except Exception as exc:
        print(f"atk: run_call failed {type(exc).__name__}: {str(exc)[:160]}", flush=True)
        try:
            st = await _convex_post("/worker/status", {"attemptId": attempt["attemptId"]})
            next_seq = int(st.get("lastSeq", 0)) + 1
            await _emit_raw(attempt["attemptId"], next_seq, "ended", {"reason": "failed"})
        except Exception:
            pass
    finally:
        gate.release(attempt["attemptId"])


def _convex_base() -> str:
    return os.environ.get("CONVEX_SITE_URL", "").rstrip("/")


async def _convex_post(path: str, payload: dict[str, Any]) -> Any:
    import httpx

    secret = control.worker_secret() or ""
    body = json.dumps(payload).encode()
    headers = control.sign_headers(secret, "POST", path, body)
    headers["Content-Type"] = "application/json"
    async with httpx.AsyncClient(timeout=15.0) as client:
        res = await client.post(f"{_convex_base()}{path}", content=body, headers=headers)
    if res.status_code >= 400:
        raise RuntimeError(f"convex {res.status_code}")
    return res.json() if res.content else {}


async def _convex_post_raw(path: str, body: bytes, content_type: str) -> Any:
    import httpx

    secret = control.worker_secret() or ""
    headers = control.sign_headers(secret, "POST", path, body)
    headers["Content-Type"] = content_type
    async with httpx.AsyncClient(timeout=20.0) as client:
        res = await client.post(f"{_convex_base()}{path}", content=body, headers=headers)
    if res.status_code >= 400:
        raise RuntimeError(f"convex {res.status_code}")
    return res.json() if res.content else {}


async def _emit_raw(attempt_id: str, seq: int, kind: str, payload: dict[str, Any]) -> None:
    await _convex_post("/worker/event", {"attemptId": attempt_id, "seq": seq, "kind": kind, "payload": payload})


async def run_call(attempt: dict[str, Any]) -> None:
    attempt_id = attempt["attemptId"]
    seq = 0

    async def emit(kind: str, payload: dict[str, Any]) -> None:
        nonlocal seq
        seq += 1
        await _emit_raw(attempt_id, seq, kind, payload)

    claim = await _convex_post("/worker/claim", {"attemptId": attempt_id})
    if not claim or not claim.get("ok"):
        return
    destination = claim.get("destination")
    if not isinstance(destination, str) or not destination.startswith("+"):
        await emit("ended", {"reason": "failed"})
        return

    await emit("dialing", {})
    session = await dial_and_wait_consent(
        destination_e164=destination,
        caller_org=str(os.environ.get("CALLER_ORG") or "Ask the Kitchen"),
        callback_number=str(os.environ.get("CALLBACK_NUMBER") or "the callback number in the written authorization"),
        branch_name=str(claim.get("branchName") or "the restaurant"),
        participant_identity="staff",
        timeout_s=15.0,
    )
    import asyncio

    async def poll_status() -> None:
        while True:
            await asyncio.sleep(2.0)
            try:
                st = await _convex_post("/worker/status", {"attemptId": attempt_id})
                if st.get("stop"):
                    await session.close()
                    return
            except Exception:
                continue

    poller = asyncio.create_task(poll_status())
    try:
        if session.decision is ConsentDecision.FAILED:
            await emit("ended", {"reason": "failed"})
            return
        await emit("answered", {})
        if session.decision is not ConsentDecision.CONSENTED:
            await emit("consent", {"decision": session.decision.value})
            return
        await emit("consent", {"decision": "consented"})

        final_events: list[tuple[str, dict[str, Any]]] = []

        async def interview_emit(kind: str, payload: dict[str, Any]) -> None:
            if kind in ("ended", "withdrawn"):
                final_events.append((kind, payload))
                return
            await emit(kind, payload)

        questions = claim.get("questions") if isinstance(claim.get("questions"), list) else attempt["questions"]
        result = await run_live_interview(session, questions, interview_emit, staff_identity="staff")
        wav = result.get("wav")
        if wav is not None and result.get("reason") != "withdrawn":
            await _convex_post_raw(f"/worker/audio/{attempt_id}", wav, "audio/wav")
        await emit("ended", {"reason": result.get("reason") or "failed"})
    finally:
        poller.cancel()
        await session.close()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8080")), access_log=False, log_level="warning")
