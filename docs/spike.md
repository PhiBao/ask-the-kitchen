# Spikes

## T03 — Consent transport (2026-12-23)

- Installed Python 3.12 packages (LiveKit 1.x, AssemblyAI plugin, FastAPI/uvicorn, httpx, Sentry SDK, pytest) into `worker/.venv`; exact versions frozen in `worker/requirements.txt`.
- Verified installed SDK signatures: `CreateSIPParticipantRequest` fields (`sip_trunk_id`, `sip_call_to`, `room_name`, `participant_identity`, `wait_until_answered`, `ringing_timeout`, `max_call_duration`), room `sip_dtmf_received` event with `SipDTMF(code, digit, participant)`, `assemblyai.TTS.synthesize` yielding audio frames, and `assemblyai.STT.stream()` / `SpeechStream.push_frame`.
- Implemented `worker/transport.py`: nothing is subscribed to or recorded before keypad consent; disclosure names the AI caller, purpose, recording/transcription/sharing and press-9 decline; 12s keypad window; room cleanup on close.
- Unit tests (`worker/tests/test_transport.py`, 6 passed): key 1 consents, key 9 declines (terminal), timeout without digits, unrelated digits and wrong participant ignored, late digit after deadline is a timeout, disclosure content.
- **Live probe (same-day addendum, 2026-12-23):** founder approved using their own phone as a consenting test participant via the Twilio validation bridge (Twilio US number forwarding to the founder through our worker's `/twiml/forward`). Real calls through Photon → LiveKit SIP → Twilio bridge → founder phone.
  - First attempts surfaced three real bugs, all fixed: (1) `room.connect` needs a signed LiveKit access JWT, not the API key (401); (2) AssemblyAI plugins must run inside `livekit.agents.utils.http_context.open()` outside the worker runtime; (3) `ringing_timeout`/`max_call_duration` are protobuf `Duration` fields (must use `timedelta`).
  - The keypad `1` DTMF event does traverse the Twilio `<Dial>` bridge correctly (`dtmf id=atk-tester digit=1`). A probe where the founder pressed too early produced zero DTMF events; when pressed after the prompt it arrived.
  - The 12-second consent timer originally began before the prompt finished playing, so the keypress landed after the window and the probe reported `timeout`. Fixed: `gate.begin()` runs after the prompt finishes playout (`AudioSource.wait_for_playout`), window is 15 s.
  - Final probe: **`probe: decision=consented elapsed_s=27.29`** (exit 0), room closed after the call. Prior timeout path observed earlier (`decision=timeout`).
  - The Twilio number's voice webhook now points at our worker's `/twiml/forward`; Chorus worker is not used. Twilio is a validation bridge only, not a product dependency or claimed sponsor.
  - No restaurant was contacted.

## T07 — Model, Treg and Firecrawl provider check (2026-12-23)

**Decision amendment (provider availability):** no Google AI (Gemini) key exists on this machine. A Nebius Token Factory key and a Firecrawl key were available in the founder's Cloudflare Secrets Store; Firecrawl was configured on this app's Convex deployments (`FIRECRAWL_API_KEY`) and Token Factory was set as `TOKENFACTORY_API_KEY`. The menu reader therefore runs Mastra `Agent.generate` with `structuredOutput` on the OpenAI-compatible Token Factory vision model `nvidia/Nemotron-3.5-Super-VL` (`https://api.tokenfactory.nebius.com/v1`), with the `@ai-sdk/google` `gemini-3.5-flash-lite` path kept as an optional fallback when `GOOGLE_GENERATIVE_AI_API_KEY` exists. Mastra remains the sponsor integration doing menu extraction; Treg remains the branch lookup; Firecrawl remains the URL menu reader.

**Real provider probe (not a fixture):**

- Treg place lookup (`POST https://treg.to/call/anyapi.google.serp.maps.place`, `query: "Sweetgreen Georgetown"`, `location: "Washington, DC"`) returned the Google Maps place "sweetgreen - Healthy Salads, Wraps, and Bowls", 1044 Wisconsin Ave NW, Washington, DC 20007, not permanently closed, phone present; cost reported $0.00092.
- Address guard: a registered branch at 1044 Wisconsin Ave NW matches the returned place (tokens 1044, wisconsin, washington, dc, 20007); a wrong registered street (3333 M St NW) is rejected → branch mismatch blocks extraction.
- Firecrawl scrape (`POST https://api.firecrawl.dev/v2/scrape`, `formats: ["markdown"]`, `onlyMainContent: true`) of `https://www.sweetgreen.com/menu` returned HTTP 200, `success: true`, 19,566 characters of markdown; the first 12,000 characters were sent to the model.
- Mastra `Agent.generate` with `structuredOutput` returned `complete: true` and legible dishes with verbatim snippets and probe hints (for example "Jammy Sunday Chicken" with a dressing hint; "Wild Chicken Bello"), through Token Factory. A tiny 32×32 test square returned a structured object as expected; larger real menus return dish lists.

**Not yet done:** the authenticated `menus:analyze` action has not been exercised end-to-end through the deployed app; that happens in T12 with a signed-in operator and a real menu photo and URL. No branch was called.
