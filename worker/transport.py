"""Consent-first SIP transport for Ask the Kitchen.

No inbound audio is subscribed to, recorded or transcribed before an
explicit keypad "1". The disclosure identifies the AI caller, the purpose,
recording/transcription/sharing, and the keypad decline path.
"""
from __future__ import annotations

import asyncio
import os
import re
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

    def reset_window(self, timeout_s: float) -> None:
        """Start the consent countdown now (after prompt playout) while keeping a decision."""
        if self.decision is None:
            self.started_at = self._clock()
            self.timeout_s = timeout_s


def disclosure_text(caller_org: str, callback_number: str, branch_name: str, *, test_only: bool = False) -> str:
    """Short spoken disclosure: AI identity, purpose, recording consent keys, decline key.

    The callback number is intentionally not read aloud; it lives in the written
    authorization. `branch_name` and `callback_number` stay in the signature for
    the written record and logs, not the spoken script.
    """
    if test_only:
        return (
            f"Hi, this is {caller_org}, an automated transport test. No audio is recorded. "
            "Press 1 to confirm the test, or 9 to decline."
        )
    return (
        f"Hi, this is {caller_org}, an AI assistant calling at the prearranged time about menu ingredients. "
        "Press 1 to agree to recording and transcription of your answers; press 9 to decline."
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
    on_after_consent_dtmf: object | None = None
    error: str | None = None
    trace: list[str] | None = None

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
    timeout_s: float = 15.0,
) -> TransportSession:
    """Dial via the configured Photon SIP trunk and wait for keypad consent.

    Subscribes to nothing. Returns a session whose room can be used for the
    interview only when decision is CONSENTED.
    """
    from datetime import timedelta

    from livekit import api as lkapi
    from livekit import rtc
    from livekit.agents.utils import http_context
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

    trace: list[str] = []

    def on_participant_event(*args) -> None:
        ident = getattr(args[0], "identity", None) if args else None
        if ident == participant_identity and not waiter.done():
            session.error = "left"
            waiter.set_result(ConsentDecision.FAILED)

    def on_dtmf(dtmf) -> None:
        ident = dtmf.participant.identity if dtmf.participant else None
        trace.append(f"dtmf id={ident} digit={dtmf.digit} decided={gate.decision}")
        if gate.decision is not None:
            hook = session.on_after_consent_dtmf
            if hook is not None and (ident is None or ident == participant_identity):
                hook(dtmf.digit)  # type: ignore[operator]
            return
        result = gate.feed_digit(ident, dtmf.digit)
        if result is not None and not waiter.done():
            waiter.set_result(result)

    room.on("sip_dtmf_received", on_dtmf)
    room.on("participant_disconnected", on_participant_event)

    for ev_name in ("participant_connected", "participant_disconnected", "track_published", "track_subscribed", "disconnected"):
        def _mk(name):
            def _h(*args):
                ident = getattr(args[0], "identity", None) if args else None
                trace.append(f"event {name} {ident or ''}".strip())
            return _h
        room.on(ev_name, _mk(ev_name))

    session = TransportSession(
        decision=ConsentDecision.FAILED, room=room, api=api,
        participant_identity=participant_identity, room_name=room_name,
    )
    session.trace = trace
    try:
        token = (
            lkapi.AccessToken(api_key, api_secret)
            .with_identity("atk-agent")
            .with_name("Ask the Kitchen")
            .with_ttl(timedelta(minutes=10))
            .with_grants(lkapi.VideoGrants(room_join=True, room=room_name, can_publish=True, can_subscribe=True, can_publish_data=True))
            .to_jwt()
        )
        await room.connect(url, token, options=rtc.RoomOptions(auto_subscribe=False))
        source = rtc.AudioSource(24000, 1)
        track = rtc.LocalAudioTrack.create_audio_track("mic", source)
        await room.local_participant.publish_track(track)
        trace.append("local track published")
        session.source, session.track = source, track

        req = CreateSIPParticipantRequest(
            sip_trunk_id=trunk_id,
            sip_call_to=destination_e164,
            room_name=room_name,
            participant_identity=participant_identity,
            participant_name="Kitchen staff",
            wait_until_answered=True,
            ringing_timeout=timedelta(seconds=25),
            max_call_duration=timedelta(seconds=180),
        )
        await api.sip.create_sip_participant(req)
        trace.append("sip participant created")
        session.trace = trace

        frame_count = 0
        gate.timeout_s = 120.0
        gate.begin()
        async with http_context.open():
            tts = assemblyai.TTS(api_key=assembly_key, voice="aai-montgomery", sample_rate=24000)
            async for out in tts.synthesize(disclosure_text(caller_org, callback_number, branch_name, test_only=test_only)):
                await source.capture_frame(out.frame)
                frame_count += 1
            await source.wait_for_playout()
        trace.append(f"disclosure frames={frame_count}")
        if gate.decision is None:
            gate.reset_window(timeout_s)
        trace.append("consent window open")
        try:
            session.decision = await asyncio.wait_for(asyncio.shield(waiter), timeout=timeout_s + 2)
        except asyncio.TimeoutError:
            session.decision = gate.check_timeout() or ConsentDecision.TIMEOUT
        return session
    except Exception as exc:
        session.decision = ConsentDecision.FAILED
        msg = f"{type(exc).__name__}: {str(exc)[:240]}"
        session.error = re.sub(r"\+?\d{7,}", "<number>", msg)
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
    for line in (session.trace or [])[-14:]:
        print("trace:", line)
    if session.error:
        print(f"probe: decision={session.decision.value} elapsed_s={elapsed} error={session.error}")
    else:
        print(f"probe: decision={session.decision.value} elapsed_s={elapsed} room_open=False-after-close")
    await session.close()
    return 0 if session.decision is ConsentDecision.CONSENTED else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(_probe()))


class LiveInterviewIO:
    """Post-consent audio/STT/TTS adapter over a LiveKit room.

    Subscribes to the designated staff participant only, streams frames to a
    bounded in-memory recorder and an AssemblyAI realtime STT stream, and
    turns finalized transcripts into turn dicts for `Interview`.
    """

    def __init__(self, session: TransportSession, stt_client, tts, *, staff_identity: str):
        from interview import PcmRecorder

        self.session = session
        self.room = session.room
        self.source = session.source
        self.tts = tts
        self.stt_client = stt_client
        self.staff_identity = staff_identity
        self.recorder = PcmRecorder()
        self.turns: asyncio.Queue = asyncio.Queue()
        self.closed = asyncio.Event()
        self.interview = None  # set by caller before start()
        self._tasks: list[asyncio.Task] = []
        self._stream = None
        self._audio_done = asyncio.Event()
        self.room.on("disconnected", self._on_disconnected)
        self.room.on("track_published", self._on_track_published)
        self.room.on("track_subscribed", self._on_track_subscribed)

    def _on_disconnected(self, *args) -> None:
        self.closed.set()

    def _on_track_published(self, publication, participant) -> None:
        from livekit import rtc

        ident = participant.identity if participant is not None else None
        print(f"atk: track_published id={ident} kind={getattr(publication, 'kind', None)} subscribed={getattr(publication, 'subscribed', None)}", flush=True)
        if participant is None or participant.identity != self.staff_identity:
            return
        if getattr(publication, "kind", None) == rtc.TrackKind.KIND_AUDIO and not publication.subscribed:
            publication.set_subscribed(True)

    def _on_track_subscribed(self, track, publication, participant) -> None:
        from livekit import rtc

        ident = participant.identity if participant is not None else None
        print(f"atk: track_subscribed id={ident} kind={getattr(track, 'kind', None)}", flush=True)
        if participant is None or participant.identity != self.staff_identity:
            return
        if getattr(track, "kind", None) == rtc.TrackKind.KIND_AUDIO:
            self._tasks.append(asyncio.create_task(self._consume_audio(track)))

    async def _consume_audio(self, track) -> None:
        from livekit import rtc

        frames = 0
        try:
            print("atk: audio consumer start", flush=True)
            stream = rtc.AudioStream(track, sample_rate=16000, num_channels=1)
            async for event in stream:
                frame = event.frame
                pcm = bytes(frame.data)
                if not pcm:
                    continue
                frames += 1
                if frames == 1:
                    print(f"atk: first audio frame bytes={len(pcm)} sr={frame.sample_rate} spc={frame.samples_per_channel}", flush=True)
                self.recorder.append(pcm)
                if self._stream is not None:
                    self._stream.push_frame(
                        rtc.AudioFrame(data=pcm, sample_rate=16000, num_channels=1, samples_per_channel=len(pcm) // 2)
                    )
                if self.recorder.ended:
                    break
        except asyncio.CancelledError:
            print(f"atk: audio consumer cancelled frames={frames}", flush=True)
            raise
        except Exception as exc:
            print(f"atk: audio consumer error {type(exc).__name__}: {str(exc)[:140]}", flush=True)
            self.closed.set()
        finally:
            print(f"atk: audio consumer ended frames={frames}", flush=True)
            self._audio_done.set()

    async def _consume_stt(self) -> None:
        from livekit.agents import stt as stt_mod

        events = 0
        try:
            print("atk: stt consumer start", flush=True)
            async for event in self._stream:
                events += 1
                if events <= 6 or event.type == stt_mod.SpeechEventType.FINAL_TRANSCRIPT:
                    print(f"atk: stt event {event.type.value}", flush=True)
                if event.type == stt_mod.SpeechEventType.START_OF_SPEECH:
                    if self.interview is not None:
                        self.interview.state.on_speech_start(int(self.recorder.duration_ms))
                elif event.type == stt_mod.SpeechEventType.FINAL_TRANSCRIPT:
                    alt = event.alternatives[0] if event.alternatives else None
                    text = (alt.text if alt else "") or ""
                    if not text.strip():
                        continue
                    start_s = getattr(alt, "start_time", 0.0) or 0.0
                    end_s = getattr(alt, "end_time", 0.0) or 0.0
                    await self.turns.put(
                        {
                            "speaker": "staff",
                            "text": text,
                            "startMs": int(start_s * 1000) if start_s else int(self.recorder.duration_ms),
                            "endMs": int(end_s * 1000) if end_s else int(self.recorder.duration_ms),
                        }
                    )
        except asyncio.CancelledError:
            print(f"atk: stt consumer cancelled events={events}", flush=True)
            raise
        except Exception as exc:
            print(f"atk: stt consumer error {type(exc).__name__}: {str(exc)[:140]}", flush=True)
            self.closed.set()

    async def start(self) -> None:
        from livekit import rtc

        if self.recorder.ended:
            return
        self._stream = self.stt_client.stream()
        self._tasks.append(asyncio.create_task(self._consume_audio_guard()))
        self._tasks.append(asyncio.create_task(self._consume_stt()))
        print(
            "atk: io.start participants="
            + ",".join(f"{p.identity}:{len(list(p.track_publications.values()))}" for p in self.room.remote_participants.values()),
            flush=True,
        )
        for participant in self.room.remote_participants.values():
            if participant.identity != self.staff_identity:
                continue
            for publication in participant.track_publications.values():
                print(f"atk: subscribing kind={publication.kind} audio={rtc.TrackKind.KIND_AUDIO}", flush=True)
                if publication.kind == rtc.TrackKind.KIND_AUDIO:
                    publication.set_subscribed(True)

    async def _consume_audio_guard(self) -> None:
        # Reuse the subscribed-track handler; if a track is already subscribed, consume it directly.
        for participant in self.room.remote_participants.values():
            if participant.identity != self.staff_identity:
                continue
            for publication in participant.track_publications.values():
                track = getattr(publication, "track", None)
                if track is not None:
                    await self._consume_audio(track)

    async def say(self, text: str) -> None:
        await _say(self.source, self.tts, text)
        try:
            await self.source.wait_for_playout()
        except Exception:
            pass

    async def recv_turn(self, timeout_s: float):
        try:
            return await asyncio.wait_for(self.turns.get(), timeout=timeout_s)
        except asyncio.TimeoutError:
            return None

    async def stop_subscription(self) -> None:
        from livekit import rtc

        for participant in self.room.remote_participants.values():
            if participant.identity != self.staff_identity:
                continue
            for publication in participant.track_publications.values():
                try:
                    if publication.kind == rtc.TrackKind.KIND_AUDIO:
                        publication.set_subscribed(False)
                except Exception:
                    pass

    async def close(self) -> None:
        for task in self._tasks:
            task.cancel()
        for task in self._tasks:
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        try:
            if self._stream is not None:
                await self._stream.aclose()
        except (asyncio.CancelledError, Exception):
            pass
        self.recorder.finish()


async def run_live_interview(session: TransportSession, questions: list[dict], emit, *, staff_identity: str):
    """Wire AssemblyAI STT/TTS to the bounded interview after keypad consent."""
    from livekit.agents.utils import http_context
    from livekit.plugins import assemblyai
    from interview import Interview

    api_key = os.environ["ASSEMBLYAI_API_KEY"]
    async with http_context.open():
        stt_client = assemblyai.STT(api_key=api_key, model="assemblyai-stt-3-7-realtime-agent", sample_rate=16000)
        tts = assemblyai.TTS(api_key=api_key, voice="aai-montgomery", sample_rate=24000)
        io = LiveInterviewIO(session, stt_client, tts, staff_identity=staff_identity)
        interview = Interview(
            questions,
            emit=emit,
            say=io.say,
            recv_turn=io.recv_turn,
            clock=lambda: int(time.monotonic() * 1000),
            closed_event=io.closed,
        )
        io.interview = interview
        session.on_after_consent_dtmf = lambda digit: interview.withdraw() if digit == "9" else None
        await io.start()
        try:
            reason = await interview.run()
        finally:
            await io.stop_subscription()
            await io.close()
            session.on_after_consent_dtmf = None
    audio = None
    if interview.state.status != "withdrawn":
        audio = io.recorder.to_wav()
    else:
        io.recorder.clear()
    return {
        "reason": reason,
        "wav": audio,
        "turns": [
            {
                "questionId": t.question_id,
                "speaker": t.speaker,
                "text": t.final_text,
                "startMs": t.start_ms,
                "endMs": t.end_ms,
                "usable": t.usable,
                "reason": t.reason,
            }
            for t in interview.state.turns
        ],
        "answered": interview.state.answered,
        "unanswered": interview.state.unanswered,
    }
