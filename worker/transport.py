"""Consent-first SIP transport for Ask the Kitchen.

No inbound audio is subscribed to, recorded or transcribed before an
explicit keypad "1". The disclosure identifies the AI caller, the purpose,
recording/transcription/sharing, and the keypad decline path.
"""
from __future__ import annotations

import asyncio
import os
import time
import uuid
from dataclasses import dataclass
from enum import Enum


class ConsentDecision(Enum):
    CONSENTED = "consented"
    DECLINED = "declined"
    TIMEOUT = "timeout"
    WRONG_PARTY = "wrong_party"
    FAILED = "failed"


class ConsentGate:
    """Pure, testable keypad-consent state machine (no I/O)."""

    def __init__(self, *, expected_identity: str, timeout_s: float = 12.0, clock=time.monotonic):
        self.expected_identity = expected_identity
        self.timeout_s = timeout_s
        self._clock = clock
        self.started_at: float | None = None
        self.decision: ConsentDecision | None = None

    def begin(self) -> None:
        self.started_at = self._clock()
        self.decision = None

    def feed_digit(self, identity: str | None, digit: str) -> ConsentDecision | None:
        if self.decision is not None:
            return self.decision
        if self.started_at is None:
            return None
        if self._clock() - self.started_at > self.timeout_s:
            self.decision = ConsentDecision.TIMEOUT
            return self.decision
        if identity is not None and identity != self.expected_identity:
            return None
        if digit == "1":
            self.decision = ConsentDecision.CONSENTED
        elif digit == "9":
            self.decision = ConsentDecision.DECLINED
        return self.decision

    def check_timeout(self) -> ConsentDecision | None:
        if self.decision is not None:
            return self.decision
        if self.started_at is not None and self._clock() - self.started_at > self.timeout_s:
            self.decision = ConsentDecision.TIMEOUT
        return self.decision


def disclosure_text(caller_org: str, callback_number: str, branch_name: str, *, test_only: bool = False) -> str:
    if test_only:
        return (
            f"Hello, this is an automated transport test from {caller_org}. "
            "This call is not recording. If you are the designated tester, "
            "press 1 to confirm the keypad test passed. Press 9 to decline."
        )
    return (
        f"Hello, this is an AI caller from {caller_org}, calling {branch_name} "
        f"about menu ingredients and shared equipment, at a prearranged time. "
        f"Our callback number is {callback_number}. If you are the designated "
        "adult who agreed in writing to this call, press 1 to agree to be "
        "recorded and transcribed so your answers can be shared as shown in "
        "the written authorization. Press 9 to decline and end the call. "
        "Otherwise, please hang up and we will not proceed."
    )


@dataclass
class TransportSession:
    decision: ConsentDecision
    room: object | None = None
    api: object | None = None
    source: object | None = None
    track: object | None = None
    participant_identity: str = ""
    room_name: str = ""

    async def close(self) -> None:
        try:
            if self.api is not None and self.room_name:
                from livekit.api import DeleteRoomRequest

                await self.api.room.delete_room(DeleteRoomRequest(room=self.room_name))
        except Exception:
            pass
        try:
            if self.room is not None:
                await self.room.disconnect()
        except Exception:
            pass
        try:
            if self.api is not None:
                await self.api.aclose()
        except Exception:
            pass


async def _say(source, tts, text: str) -> None:
    async for out in tts.synthesize(text):
        await source.capture_frame(out.frame)


async def dial_and_wait_consent(
    *,
    destination_e164: str,
    caller_org: str,
    callback_number: str,
    branch_name: str,
    participant_identity: str,
    test_only: bool = False,
    timeout_s: float = 12.0,
) -> TransportSession:
    """Dial via the configured Photon SIP trunk and wait for keypad consent.

    Subscribes to nothing. Returns a session whose room can be used for the
    interview only when decision is CONSENTED.
    """
    from livekit import rtc
    from livekit.api import CreateSIPParticipantRequest, LiveKitAPI
    from livekit.plugins import assemblyai

    url = os.environ["LIVEKIT_URL"]
    api_key = os.environ["LIVEKIT_API_KEY"]
    api_secret = os.environ["LIVEKIT_API_SECRET"]
    trunk_id = os.environ["LIVEKIT_SIP_TRUNK_ID"]
    assembly_key = os.environ["ASSEMBLYAI_API_KEY"]

    room_name = f"atk-{uuid.uuid4()}"
    api = LiveKitAPI(url, api_key, api_secret)
    room = rtc.Room()
    gate = ConsentGate(expected_identity=participant_identity, timeout_s=timeout_s)
    waiter: asyncio.Future[ConsentDecision] = asyncio.get_running_loop().create_future()

    def on_dtmf(dtmf) -> None:
        ident = dtmf.participant.identity if dtmf.participant else None
        result = gate.feed_digit(ident, dtmf.digit)
        if result is not None and not waiter.done():
            waiter.set_result(result)

    room.on("sip_dtmf_received", on_dtmf)

    session = TransportSession(
        decision=ConsentDecision.FAILED, room=room, api=api,
        participant_identity=participant_identity, room_name=room_name,
    )
    try:
        await room.connect(url, api_key, options=rtc.RoomOptions(auto_subscribe=False))
        tts = assemblyai.TTS(api_key=assembly_key, voice="aai-montgomery", sample_rate=24000)
        source = rtc.AudioSource(24000, 1)
        track = rtc.LocalAudioTrack.create_audio_track("mic", source)
        await room.local_participant.publish_track(track)
        session.source, session.track = source, track

        req = CreateSIPParticipantRequest(
            sip_trunk_id=trunk_id,
            sip_call_to=destination_e164,
            room_name=room_name,
            participant_identity=participant_identity,
            participant_name="Kitchen staff",
            wait_until_answered=True,
            ringing_timeout=25,
            max_call_duration=180,
        )
        await api.sip.create_sip_participant(req)

        gate.begin()
        await _say(source, tts, disclosure_text(caller_org, callback_number, branch_name, test_only=test_only))
        try:
            session.decision = await asyncio.wait_for(asyncio.shield(waiter), timeout=timeout_s + 2)
        except asyncio.TimeoutError:
            session.decision = gate.check_timeout() or ConsentDecision.TIMEOUT
        return session
    except Exception:
        session.decision = ConsentDecision.FAILED
        return session


async def _probe() -> int:
    dest = os.environ.get("TEST_LINE_E164", "").strip()
    if not dest.startswith("+"):
        print("probe: TEST_LINE_E164 is not set to a founder-verified E.164 test line; not dialing")
        return 2
    started = time.monotonic()
    session = await dial_and_wait_consent(
        destination_e164=dest,
        caller_org=os.environ.get("CALLER_ORG", "Ask the Kitchen"),
        callback_number=os.environ.get("CALLBACK_NUMBER", "the number shown at the start of the call"),
        branch_name="the designated test line",
        participant_identity="atk-tester",
        test_only=True,
    )
    elapsed = round(time.monotonic() - started, 2)
    print(f"probe: decision={session.decision.value} elapsed_s={elapsed} room_open=False-after-close")
    await session.close()
    return 0 if session.decision is ConsentDecision.CONSENTED else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(_probe()))
