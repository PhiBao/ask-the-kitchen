"""Bounded, consent-first phone interview for Ask the Kitchen.

Nothing here speaks free-form model text. The script is the approved
question list compiled server-side. Everything is kept in memory only,
and withdrawal wipes the buffer and turns immediately.
"""
from __future__ import annotations

import asyncio
import io
import struct
import time
import wave
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

SAMPLE_RATE = 16_000
MAX_RECORDING_SECONDS = 165.0
DEFAULT_LISTEN_TIMEOUT_S = 15.0
DEFAULT_GRACE_S = 2.5

DisclosureCheck = Callable[[], str]


@dataclass
class Turn:
    question_id: str | None
    speaker: str
    final_text: str
    start_ms: int
    end_ms: int
    usable: bool
    reason: str | None = None


class PcmRecorder:
    """Bounded 16 kHz mono s16le PCM buffer that can export a WAV in memory."""

    def __init__(self, sample_rate: int = SAMPLE_RATE, max_seconds: float = MAX_RECORDING_SECONDS):
        self.sample_rate = sample_rate
        self.max_bytes = int(sample_rate * max_seconds) * 2
        self._buf = bytearray()
        self.ended = False

    @property
    def bytes_len(self) -> int:
        return len(self._buf)

    @property
    def duration_ms(self) -> int:
        return int(len(self._buf) / 2 / self.sample_rate * 1000)

    def append(self, pcm: bytes) -> bool:
        """Append post-consent PCM. Returns False if ignored (ended or over cap)."""
        if self.ended or not pcm:
            return False
        if len(self._buf) + len(pcm) > self.max_bytes:
            remaining = self.max_bytes - len(self._buf)
            if remaining > 0:
                self._buf.extend(pcm[:remaining])
            self.ended = True
            return False
        self._buf.extend(pcm)
        return True

    def finish(self) -> bytes:
        self.ended = True
        return bytes(self._buf)

    def to_wav(self) -> bytes:
        out = io.BytesIO()
        with wave.open(out, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(self.sample_rate)
            w.writeframes(bytes(self._buf))
        return out.getvalue()

    def clear(self) -> None:
        for i in range(len(self._buf)):
            self._buf[i] = 0
        self._buf.clear()
        self.ended = True


@dataclass
class InterviewState:
    questions: list[dict[str, str]]
    max_seconds: float = MAX_RECORDING_SECONDS
    started_at_ms: int | None = None
    current: int = 0
    status: str = "idle"  # idle | asking | listening | ended | withdrawn
    assistant_speaking: bool = False
    overlap_in_question: bool = False
    speech_started_at_ms: int | None = None
    last_final_at_ms: int | None = None
    end_reason: str | None = None
    recorder: PcmRecorder = field(default_factory=PcmRecorder)
    turns: list[Turn] = field(default_factory=list)
    answered: list[str] = field(default_factory=list)
    unanswered: list[str] = field(default_factory=list)

    # Lifecycle -------------------------------------------------------------
    def start(self, now_ms: int) -> None:
        if self.status != "idle":
            return
        if not self.questions:
            raise ValueError("no approved questions")
        self.started_at_ms = now_ms
        self.status = "asking"
        self.current = 0

    def elapsed_ms(self, now_ms: int) -> int:
        if self.started_at_ms is None:
            return 0
        return now_ms - self.started_at_ms

    def watchdog_expired(self, now_ms: int) -> bool:
        return self.started_at_ms is not None and self.elapsed_ms(now_ms) >= int(self.max_seconds * 1000)

    def expire(self, now_ms: int) -> bool:
        if self.status in ("ended", "withdrawn"):
            return False
        if not self.watchdog_expired(now_ms):
            return False
        for q in self.questions:
            qid = q["id"]
            if qid not in self.answered and qid not in self.unanswered:
                self.unanswered.append(qid)
        self.overlap_in_question = False
        self.speech_started_at_ms = None
        self.last_final_at_ms = None
        self._end("watchdog")
        return True

    def _end(self, reason: str) -> None:
        self.status = "ended"
        self.end_reason = reason
        self.assistant_speaking = False

    def _close_current(self, reason: str) -> None:
        if 0 <= self.current < len(self.questions):
            qid = self.questions[self.current]["id"]
            if qid not in self.answered and qid not in self.unanswered:
                self.unanswered.append(qid)
        self.overlap_in_question = False
        self.speech_started_at_ms = None
        self.last_final_at_ms = None

    # Assistant speech ------------------------------------------------------
    def assistant_play_start(self) -> None:
        if self.status in ("ended", "withdrawn"):
            return
        self.assistant_speaking = True

    def assistant_play_end(self) -> None:
        self.assistant_speaking = False
        if self.status == "asking":
            self.status = "listening"

    # Inbound audio / turns -------------------------------------------------
    def on_speech_start(self, now_ms: int) -> None:
        if self.status in ("ended", "withdrawn", "idle"):
            return
        if self.assistant_speaking:
            self.overlap_in_question = True
        if self.speech_started_at_ms is None:
            self.speech_started_at_ms = now_ms

    def on_final_turn(
        self,
        *,
        speaker: str,
        text: str,
        start_ms: int,
        end_ms: int,
        now_ms: int,
    ) -> Turn | None:
        """Record a finalized staff turn for the current question window."""
        if self.status in ("ended", "withdrawn", "idle"):
            return None
        if speaker != "staff":
            return None
        clean = " ".join((text or "").split())
        if not clean:
            return None
        # Keypad tones and other non-speech can surface as a bare number ("2.").
        # They are not answers to our open questions and must not close the turn.
        if not any(ch.isalpha() for ch in clean):
            return None
        if self.recorder.duration_ms and start_ms > self.recorder.duration_ms:
            return None
        qid = self.questions[self.current]["id"] if 0 <= self.current < len(self.questions) else None
        overlap = self.assistant_speaking or self.overlap_in_question
        turn = Turn(
            question_id=None if overlap else qid,
            speaker="staff",
            final_text=clean,
            start_ms=max(0, start_ms),
            end_ms=max(start_ms, end_ms),
            usable=not overlap,
            reason="overlap" if overlap else None,
        )
        self.turns.append(turn)
        self.last_final_at_ms = now_ms
        if not overlap and qid is not None and qid not in self.answered:
            self.answered.append(qid)
        return turn

    def complete_question(self) -> dict[str, str] | None:
        """Close the current question and move to the next; returns next question."""
        if self.status in ("ended", "withdrawn"):
            return None
        self._close_current("no answer")
        self.current += 1
        if self.current >= len(self.questions):
            return None
        self.status = "asking"
        return self.questions[self.current]

    def current_question(self) -> dict[str, str] | None:
        if 0 <= self.current < len(self.questions):
            return self.questions[self.current]
        return None

    # Withdrawal ------------------------------------------------------------
    def withdraw(self) -> None:
        self.turns = []
        self.answered = []
        self.unanswered = []
        self.recorder.clear()
        self.status = "withdrawn"
        self.end_reason = "withdrawn"
        self.assistant_speaking = False


EmitFn = Callable[[str, dict[str, Any]], Awaitable[None]]
SayFn = Callable[[str], Awaitable[None]]
RecvTurnFn = Callable[[float], Awaitable[dict[str, Any] | None]]
ClockFn = Callable[[], int]


class Interview:
    """Runs the approved script with injected I/O so it is testable offline."""

    def __init__(
        self,
        questions: list[dict[str, str]],
        *,
        emit: EmitFn,
        say: SayFn,
        recv_turn: RecvTurnFn,
        clock: ClockFn = lambda: int(time.monotonic() * 1000),
        listen_timeout_s: float = DEFAULT_LISTEN_TIMEOUT_S,
        grace_s: float = DEFAULT_GRACE_S,
        closed_event: asyncio.Event | None = None,
        consent: bool = True,
    ):
        self.state = InterviewState(questions=questions)
        self.emit = emit
        self.say = say
        self.recv_turn = recv_turn
        self.clock = clock
        self.listen_timeout_s = listen_timeout_s
        self.grace_s = grace_s
        self.closed_event = closed_event
        self.consent = consent

    async def _emit(self, kind: str, payload: dict[str, Any]) -> None:
        if self.state.status == "withdrawn":
            return
        await self.emit(kind, payload)

    async def run(self) -> str:
        if not self.consent:
            raise PermissionError("consent required before the interview")
        self.state.start(self.clock())
        await self._emit("question", {"index": 0, "questionId": self.state.questions[0]["id"], "text": self.state.questions[0]["text"]})

        while True:
            if self.state.status in ("ended", "withdrawn"):
                break
            if self.closed_event is not None and self.closed_event.is_set():
                self.state._close_current("disconnected")
                self.state._end("disconnected")
                break
            if self.state.watchdog_expired(self.clock()):
                self.state.expire(self.clock())
                break

            q = self.state.current_question()
            if q is None:
                break
            self.state.assistant_play_start()
            await self.say(q["text"])
            if self.state.status == "withdrawn":
                break
            self.state.assistant_play_end()

            got_any = False
            # A question keeps its full listening window. Only a usable answer
            # shortens the wait to a brief grace period for a continuation;
            # overlap/noise must not cut off the rest of the window.
            deadline_ms = self.clock() + int(self.listen_timeout_s * 1000)
            while True:
                if self.state.status in ("ended", "withdrawn"):
                    break
                if self.state.watchdog_expired(self.clock()):
                    self.state.expire(self.clock())
                    break
                remaining_s = (deadline_ms - self.clock()) / 1000.0
                if remaining_s <= 0:
                    break
                turn = await self.recv_turn(remaining_s)
                if self.state.status in ("ended", "withdrawn"):
                    break
                if turn is None:
                    break
                if turn.get("speaker") != "staff":
                    continue
                recorded = self.state.on_final_turn(
                    speaker="staff",
                    text=turn.get("text", ""),
                    start_ms=int(turn.get("startMs", 0)),
                    end_ms=int(turn.get("endMs", 0)),
                    now_ms=self.clock(),
                )
                if recorded is None:
                    continue
                if recorded.usable:
                    got_any = True
                    deadline_ms = self.clock() + int(self.grace_s * 1000)
                await self._emit(
                    "turn",
                    {
                        "questionId": recorded.question_id,
                        "speaker": "staff",
                        "text": recorded.final_text,
                        "startMs": recorded.start_ms,
                        "endMs": recorded.end_ms,
                        "usable": recorded.usable,
                        "reason": recorded.reason,
                    },
                )

            if self.state.status in ("ended", "withdrawn"):
                break
            nxt = self.state.complete_question()
            if nxt is None:
                # Attempt closing line only if the call is still open.
                if self.state.status not in ("ended", "withdrawn"):
                    await self.say("Thank you. That is all we will ask. Please confirm any details with the diner at the table.")
                    self.state._end("complete")
                break
            await self._emit("question", {"index": self.state.current, "questionId": nxt["id"], "text": nxt["text"]})
            _ = got_any

        if self.state.status == "withdrawn":
            await self.emit("withdrawn", {"reason": "withdrawn"})
            return "withdrawn"
        await self._emit("ended", {"reason": self.state.end_reason or "complete"})
        return self.state.end_reason or "complete"

    def withdraw(self) -> None:
        """Called from the DTMF/opt-out handler at any time."""
        self.state.withdraw()
