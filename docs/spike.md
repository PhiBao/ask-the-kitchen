# Spikes

## T03 — Consent transport (2026-12-23)

- Installed Python 3.12 packages (LiveKit 1.x, AssemblyAI plugin, FastAPI/uvicorn, httpx, Sentry SDK, pytest) into `worker/.venv`; exact versions frozen in `worker/requirements.txt`.
- Verified installed SDK signatures: `CreateSIPParticipantRequest` fields (`sip_trunk_id`, `sip_call_to`, `room_name`, `participant_identity`, `wait_until_answered`, `ringing_timeout`, `max_call_duration`), room `sip_dtmf_received` event with `SipDTMF(code, digit, participant)`, `assemblyai.TTS.synthesize` yielding audio frames, and `assemblyai.STT.stream()` / `SpeechStream.push_frame`.
- Implemented `worker/transport.py`: nothing is subscribed to or recorded before keypad consent; disclosure names the AI caller, purpose, recording/transcription/sharing and press-9 decline; 12s keypad window; room cleanup on close.
- Unit tests (`worker/tests/test_transport.py`, 6 passed): key 1 consents, key 9 declines (terminal), timeout without digits, unrelated digits and wrong participant ignored, late digit after deadline is a timeout, disclosure content.
- **Live probe not run:** `--probe` requires `TEST_LINE_E164` set to a founder-verified test line with explicit clearance to dial it. It correctly refused (exit 2) because no such line/clearance was provided in this build session. No restaurants were contacted.
