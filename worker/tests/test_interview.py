import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest

from interview import Interview, InterviewState, PcmRecorder

QUESTIONS = [
    {"id": "q1-ingredients", "text": "For Pad Thai, which of peanut are ingredients?"},
    {"id": "q1-equipment", "text": "For Pad Thai, what equipment is also used with peanut?"},
]


class Clock:
    def __init__(self):
        self.now = 0

    def __call__(self):
        return self.now


def test_overlap_invalidates_answer():
    state = InterviewState(questions=QUESTIONS)
    state.start(0)
    state.assistant_play_start()
    state.on_speech_start(100)
    turn = state.on_final_turn(speaker="staff", text="yes probably", start_ms=100, end_ms=900, now_ms=1000)
    assert turn is not None and turn.usable is False and turn.question_id is None
    assert "q1-ingredients" not in state.answered
    state.assistant_play_end()
    nxt = state.complete_question()
    assert nxt == QUESTIONS[1]
    assert "q1-ingredients" in state.unanswered


def test_overlap_flag_persists_for_whole_question():
    state = InterviewState(questions=QUESTIONS)
    state.start(0)
    state.assistant_play_start()
    state.on_speech_start(50)
    state.assistant_play_end()
    turn = state.on_final_turn(speaker="staff", text="no", start_ms=50, end_ms=400, now_ms=500)
    assert turn.usable is False
    assert state.answered == []


def test_withdrawal_clears_everything_and_stops_late_turns():
    state = InterviewState(questions=QUESTIONS)
    state.start(0)
    state.recorder.append(b"\x01\x00" * 1600)
    state.on_final_turn(speaker="staff", text="contains peanuts", start_ms=0, end_ms=200, now_ms=200)
    assert len(state.turns) == 1 and state.recorder.bytes_len > 0
    state.withdraw()
    assert state.turns == [] and state.recorder.bytes_len == 0
    assert state.status == "withdrawn"
    assert state.on_final_turn(speaker="staff", text="late", start_ms=0, end_ms=10, now_ms=300) is None
    assert state.recorder.append(b"\x02\x00" * 10) is False
    assert state.turns == []


def test_wrong_speaker_is_ignored():
    state = InterviewState(questions=QUESTIONS)
    state.start(0)
    assert state.on_final_turn(speaker="assistant", text="i think it is fine", start_ms=0, end_ms=10, now_ms=20) is None
    assert state.turns == [] and state.answered == []


def test_no_consent_cannot_start_interview():
    async def run():
        async def emit(kind, payload):
            pass

        async def say(text):
            pass

        async def recv(timeout_s):
            return None

        interview = Interview(QUESTIONS, emit=emit, say=say, recv_turn=recv, consent=False)
        with pytest.raises(PermissionError):
            await interview.run()

    asyncio.run(run())


def test_disconnect_ends_without_inventing_answers():
    async def run():
        events = []

        async def emit(kind, payload):
            events.append((kind, payload))

        async def say(text):
            pass

        async def recv(timeout_s):
            return None

        closed = asyncio.Event()
        closed.set()
        interview = Interview(QUESTIONS, emit=emit, say=say, recv_turn=recv, closed_event=closed)
        reason = await interview.run()
        assert reason == "disconnected"
        assert interview.state.turns == []
        assert [e[0] for e in events][-1] == "ended"
        assert all(k != "turn" for k, _ in events)

    asyncio.run(run())


def test_watchdog_ends_interview_and_marks_remaining_unanswered():
    clock = Clock()
    state = InterviewState(questions=QUESTIONS, max_seconds=165)
    state.start(0)
    assert state.expire(1000) is False
    clock.now = 165_000
    assert state.expire(165_000) is True
    assert state.status == "ended" and state.end_reason == "watchdog"
    assert state.unanswered == ["q1-ingredients", "q1-equipment"]
    assert state.on_final_turn(speaker="staff", text="late answer", start_ms=0, end_ms=10, now_ms=165_001) is None


def test_pcm_recorder_is_bounded_and_exports_wav():
    rec = PcmRecorder(sample_rate=16_000, max_seconds=1.0)
    assert rec.append(b"\x00\x01" * 16_000) is True
    assert rec.duration_ms == 1000
    assert rec.append(b"\x00\x01" * 100) is False
    assert rec.ended is True
    wav = rec.to_wav()
    assert wav[:4] == b"RIFF" and wav[8:12] == b"WAVE"
    rec.clear()
    assert rec.bytes_len == 0


def test_scripted_question_answered_then_closing_line():
    async def run():
        clock = Clock()
        events = []
        said = []
        answered: set[str] = set()
        held: dict[str, Interview] = {}

        async def emit(kind, payload):
            events.append((kind, payload))

        async def say(text):
            said.append(text)
            clock.now += 500

        async def recv(timeout_s):
            clock.now += 300
            qid = held["iv"].state.current_question()["id"]
            if qid in answered:
                return None
            answered.add(qid)
            if qid == "q1-ingredients":
                return {"speaker": "staff", "text": "The sauce has peanut.", "startMs": 200, "endMs": 900}
            return {"speaker": "staff", "text": "The same wok is used.", "startMs": 1200, "endMs": 1800}

        interview = Interview(QUESTIONS, emit=emit, say=say, recv_turn=recv, clock=clock, listen_timeout_s=1, grace_s=0.1)
        held["iv"] = interview
        reason = await interview.run()
        assert reason == "complete"
        assert interview.state.answered == ["q1-ingredients", "q1-equipment"]
        kinds = [k for k, _ in events]
        assert kinds.count("turn") == 2 and kinds[-1] == "ended"
        assert len(said) == 3  # two questions + closing line
        assert "Thank you" in said[-1]

    asyncio.run(run())


def test_interview_withdraw_stops_promptly():
    async def run():
        events = []
        interview = None

        async def emit(kind, payload):
            events.append((kind, payload))

        async def say(text):
            pass

        async def recv(timeout_s):
            return None

        interview = Interview(QUESTIONS, emit=emit, say=say, recv_turn=recv)
        interview.consent = True
        interview.state.start(0)
        interview.withdraw()
        reason = await interview.run()
        assert reason == "withdrawn"
        assert interview.state.turns == [] and interview.state.recorder.bytes_len == 0

    asyncio.run(run())


def test_bare_keypad_tone_is_not_an_answer():
    state = InterviewState(questions=QUESTIONS)
    state.start(0)
    assert state.on_final_turn(speaker="staff", text="2.", start_ms=0, end_ms=200, now_ms=300) is None
    assert state.turns == [] and state.answered == []


def test_overlap_noise_does_not_shorten_listen_window():
    async def run():
        clock = Clock()
        said = []

        async def emit(kind, payload):
            pass

        async def say(text):
            said.append(text)
            clock.now += 500

        script = [
            # Q1: overlapping noise, then the real answer near the end of the window.
            {"speaker": "staff", "text": "2.", "startMs": 100, "endMs": 200},
            {"speaker": "staff", "text": "The sauce has peanut.", "startMs": 200, "endMs": 900},
            None,
            {"speaker": "staff", "text": "The same wok is used.", "startMs": 1200, "endMs": 1800},
            None,
        ]
        waits = []

        async def recv(timeout_s):
            waits.append(timeout_s)
            clock.now += 300
            return script.pop(0) if script else None

        interview = Interview(QUESTIONS, emit=emit, say=say, recv_turn=recv, clock=clock, listen_timeout_s=1.0, grace_s=0.1)
        reason = await interview.run()
        assert reason == "complete"
        assert interview.state.answered == ["q1-ingredients", "q1-equipment"]
        assert len(said) == 3
        # First wait is the full 1s window; after the noise the remaining window is still offered.
        assert waits[0] == 1.0
        assert 0.0 < waits[1] < 1.0

    asyncio.run(run())
