import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from transport import ConsentDecision, ConsentGate, disclosure_text


class FakeClock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


def test_key_1_consents_from_expected_participant():
    clock = FakeClock()
    gate = ConsentGate(expected_identity="staff-1", clock=clock)
    gate.begin()
    clock.now = 3.0
    assert gate.feed_digit("staff-1", "1") is ConsentDecision.CONSENTED


def test_key_9_declines_and_is_terminal():
    clock = FakeClock()
    gate = ConsentGate(expected_identity="staff-1", clock=clock)
    gate.begin()
    assert gate.feed_digit("staff-1", "9") is ConsentDecision.DECLINED
    assert gate.feed_digit("staff-1", "1") is ConsentDecision.DECLINED


def test_timeout_without_any_digit():
    clock = FakeClock()
    gate = ConsentGate(expected_identity="staff-1", timeout_s=12.0, clock=clock)
    gate.begin()
    clock.now = 12.5
    assert gate.check_timeout() is ConsentDecision.TIMEOUT


def test_other_digits_and_wrong_participant_do_not_decide():
    clock = FakeClock()
    gate = ConsentGate(expected_identity="staff-1", clock=clock)
    gate.begin()
    assert gate.feed_digit("staff-1", "5") is None
    assert gate.feed_digit("someone-else", "1") is None
    assert gate.feed_digit(None, "1") is ConsentDecision.CONSENTED


def test_late_digit_after_deadline_is_timeout_not_consent():
    clock = FakeClock()
    gate = ConsentGate(expected_identity="staff-1", timeout_s=12.0, clock=clock)
    gate.begin()
    clock.now = 20.0
    assert gate.feed_digit("staff-1", "1") is ConsentDecision.TIMEOUT


def test_disclosure_identifies_ai_recording_and_decline():
    text = disclosure_text("Ask the Kitchen", "+1 555 0100", "Test Bistro")
    assert "AI caller" in text
    assert "recorded and transcribed" in text
    assert "press 1" in text.lower()
    assert "press 9" in text.lower()
    assert "+1 555 0100" in text
