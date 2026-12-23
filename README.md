# Ask the Kitchen

**Ask about the dish. Ask about the fryer.**

- **Live app:** https://ask-the-kitchen.vercel.app
- **Public repo:** https://github.com/PhiBao/ask-the-kitchen
- **Build log:** [hackathon.md](hackathon.md)
- **Diagrams:** [how it works](docs/how-it-works.png) · [architecture](docs/architecture.png) · [audio gate and access](docs/flow.svg)

A menu tells you what sounds good. It cannot tell you which sauce contains sesame, or whether the fryer is shared with peanut dishes. Ask the Kitchen turns a real menu into the exact two-lane question sheet to ask a restaurant, runs the consented call script, keeps the staff's exact words beside each question, and turns the reviewed words into a private, expiring pass for the table.

It is a record of a conversation, not a safety verdict. There are no “safe to eat” answers, scores or green/red dish ratings. Questions that were not answered stay visible as gaps.

![How Ask the Kitchen works: pick dishes and topics, build a question sheet from the registered menu, approve a consent-gated call where staff press 1 before audio starts, confirm exact words while leaving gaps visible, then show a private two-hour pass at the table](docs/how-it-works.png)

*The guest planner stops after the question sheet with no call. The complete call available today is a technical rehearsal with simulated staff; no real restaurant has been called and no public proof is published yet.*

## Why it matters

A diner with a food allergy or a caregiver planning dinner usually gets one of two things today: a menu scanner that ends at “ask your server,” or a rushed call where the details are easy to misremember. The hard questions are specific: what is in the dressing, and what equipment touched the dish.

Ask the Kitchen gives the diner something concrete to do before and during the meal:

- a short, exact question sheet built from the restaurant's real menu;
- an owner-reviewed record of what staff actually said, with the recording and timestamps;
- explicit gaps where nobody answered or accounts conflicted;
- a small private pass they can show at the table, which expires and contains no audio or account data.

## Try it now

1. Open https://ask-the-kitchen.vercel.app.
2. **Try the live menu planner** without an account: **Examples** → choose a registered restaurant → confirm the adult/processing statement → **Make a question plan** → choose up to 3 dishes and 1–3 topics. It reads the restaurant's exact registered public menu URL and produces the two questions per dish, ending with **“Questions only. No restaurant was called.”** Nothing is saved.
3. **See the reviewed-call design:** sign in with the founder's WorkOS account and open **Household → Previous checks → Complete**. The completed technical rehearsal is clearly labelled **“Technical rehearsal — simulated staff (not a restaurant)”**. Its review page plays the real recorded answers, shows the exact questions and timestamps, and explains the pass time limit.

Direct routes: `/` home · `/new` question sheet wizard · `/check/:id` plan/call/review · `/proof` guest planner and published examples · `/household` profiles and previous checks · `/p/#<token>` private pass.

## What is technically proven today

| Capability | Observed evidence |
|---|---|
| **Real menu → exact question sheet** | Live guest planner read `https://www.sweetgreen.com/menu` through Firecrawl and Mastra/Token Factory, returned 10 dishes with names and menu lines, accepted Chicken Pesto Parm + Peanut + Sesame, and generated the exact ingredient and shared-equipment questions. Also verified through the signed-in `/new` flow. |
| **Consent-gated call path** | Real outbound rehearsal call from the Fly worker through LiveKit SIP and the validation-only Twilio bridge to the founder's phone: short AI disclosure played, keypad `1` accepted before audio subscription/recording/STT, two questions asked, two spoken answers captured. Earlier attempts surfaced and fixed prompt-timing, cleanup, watchdog and keypad-noise bugs. |
| **Recorded answers → reviewed quotes** | 40.48 s WAV uploaded through the signed worker endpoint; Mastra/Token Factory alignment produced two exact verbatim candidates. The owner confirmed both in the browser with real audio playback, seek markers and transcript, and the check moved to **`complete`**. |
| **Private Called-Ahead Pass lifecycle** | Owner previews the redacted pass, creates one active link at `/p/#<token>`, opens it in another tab (fragment removed before paint), and revokes it; the already-open tab switches to the neutral unavailable screen. Tokens are stored only as SHA-256 hashes. |
| **Consent-first backend** | Convex schema/indexes, authz by WorkOS subject and household role, atomic single-call dispatch, HMAC-signed worker routes with nonce replay protection, single-flight worker gate, budgets, protected media handler, retention crons, and proof release tables. |
| **Guest planner limits** | Exact registered URL only, no dialing controls, no stored plan, adult affirmation, global cap 5/hour, per-IP daily cap 8/day, and guest usage stops at 90/100 menu units so the final 10 stay for live testing. |
| **Telemetry and probes** | Sentry allowlist sanitizers on client and worker with canary tests; benign probes accepted by Sentry as `PYTHON-FASTAPI-8` (javascript) and `PYTHON-FASTAPI-7` (python), with only allowlisted tags and exception code present. Validation bridge fails closed without its deployment key. |
| **Automated checks** | **64 Vitest tests** across 12 files, **33 Python tests**, **11/11 Playwright tests** against production (desktop, 390px and 320px, keyboard focus, invalid pass, guest no-dial, signed-out routes), clean `pnpm build`, and `pnpm audit --prod` with no known vulnerabilities. |

**The honest boundary:** no real restaurant has been called yet, and `/proof` shows **“No calls published yet.”** The complete live call is a rehearsal with a consenting simulated staff member, labelled throughout as **not a restaurant and not validation**. The telephony, speech, storage, alignment, review, pass and security paths are real; real-venue authorization, vendor retention clearance and public release remain the next step. The guest planner does not need that step and works now.

## How it works

![Ask the Kitchen architecture: the diner browser and menu reader connect to a Convex backend, which sends a signed call through the consent-gated Fly worker to a staff phone and issues a private two-hour pass](docs/architecture.png)

**Stack:** Vercel SPA (Vite + React 19 + TypeScript) → Convex prod (authz, dispatch, budgets, storage, crons, passes, proof) → Fly worker (Python 3.12, LiveKit Agents, AssemblyAI) → LiveKit SIP → staff phone. Convex reaches the worker on signed HTTPS routes (`/worker/claim`, `/worker/event`, `/worker/audio`). Rehearsals route the validation-only Twilio bridge to the founder's phone with simulated staff; no real venue is called.

[docs/flow.svg](docs/flow.svg) answers the central privacy question: **no audio is subscribed, buffered, recorded or transcribed before keypad 1**, and it maps who can read what afterwards.

- **Before consent:** the worker listens for DTMF only. The spoken disclosure is two short sentences: AI identity/purpose, `Press 1` for recording and transcription consent, `Press 9` to decline.
- **After consent:** the worker subscribes to staff audio, records bounded PCM in memory, streams to AssemblyAI STT and speaks only the approved compiled questions through AssemblyAI TTS. There is no free-form model speech.
- **Turns and quotes:** a bare keypad tone or overlapping speech is never an answer. Alignment may return only an exact full finalized turn for the right question; the owner listens and confirms **Matches the audio** or **Leave unresolved**. Conflicts and silence stay explicit.
- **Pass:** 32-byte token generated with Web Crypto, SHA-256 hash persisted, raw token returned once, fragment removed with `history.replaceState`, no audio/transcript/account/internal IDs, two-hour expiry fixed at call end. Revocation and expiry clear the live page.
- **Retention:** drafts 24h, photos/audio 24h, checks 7 days, passes/releases revoked on expiry/withdrawal/removal; cleanup queue with bounded backoff.

## Sponsor and partner evidence

| Partner / tool | Why it is used | Where |
|---|---|---|
| **Convex** | Realtime state, authz, transactional dispatch, budgets, storage, HTTP endpoints, crons, pass/proof tables | `convex/schema.ts`, `checks.ts`, `dispatch.ts`, `jobs.ts`, `evidence.ts`, `passes.ts`, `proof.ts`, `http.ts`, `cleanup.ts`, `crons.ts` |
| **WorkOS AuthKit** | Sign-in, household roles and JWT verification for protected media | `src/main.tsx:189-193`, `convex/auth.config.ts`, `convex/access.ts`, `convex/household.ts`, `convex/http.ts:161,234` |
| **Firecrawl** | Scrapes the registered public menu URL to markdown | `convex/providers.ts:72-86` (`scrapeMenu`), used by `runMenu` (`:88`) and `runPreview` (`:157`) |
| **Treg** | Branch identity lookup and address match before real-branch menu reading | `convex/providers.ts:40-70,103` |
| **Mastra + Token Factory** | Structured menu extraction and evidence alignment agents (`nvidia/Nemotron-3.5-Super-VL`) | `convex/model.ts:2,80-124,136-170`; `convex/menus.ts:128-170` |
| **AssemblyAI** | Real-time STT and script TTS in the consented call | `worker/transport.py:231,480-481`, `worker/interview.py` |
| **Sentry** | Allowlist-only error capture, live receipts verified | `src/monitor.ts:24-93`, `worker/server.py:37-108`, `tests/privacy.test.ts`, `worker/tests/test_privacy.py` |
| **Photon** (configured only) | Voice number/SIP trunk in LiveKit Cloud; no Photon SDK call in repo | `worker/transport.py:152,214` via `LIVEKIT_SIP_TRUNK_ID`; not claimed as a code integration |
| **Juice** (design tool, not a partner) | Design direction for the review screen and visual system | Generation `gen_a-o8g9XIqgyFlSSWP61OfXLm`; self-hosted Tinos/Arimo |

## Development

Requires Node ≥ 24, pnpm, Python 3.12 for the worker, and existing Convex, Vercel, Fly and WorkOS configuration. Copy `.env.example` to `.env.local`; names only, never commit values.

```bash
pnpm install
pnpm test                                              # 64 Vitest tests
worker/.venv/bin/python -m pytest worker/tests -q      # 33 Python tests
pnpm build                                             # tsc --noEmit + Vite build
pnpm exec playwright test                              # 11 public/mobile/keyboard tests

npx convex deploy
npx vercel deploy --prod
cd worker && fly deploy --config fly.toml --dockerfile Dockerfile --remote-only
```

Key environment names are listed in [.env.example](.env.example): browser `VITE_CONVEX_URL`, `VITE_CONVEX_SITE_URL`, `VITE_WORKOS_CLIENT_ID`, `VITE_WORKOS_REDIRECT_URI`, `VITE_SENTRY_DSN`, `VITE_BUILD_ID`; Convex `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `TOKENFACTORY_API_KEY`, optional `GOOGLE_GENERATIVE_AI_API_KEY`, `TREG_API_KEY`, `FIRECRAWL_API_KEY`, `WORKER_URL`, `WORKER_SHARED_SECRET`, `APP_ORIGIN`, `PILOT_ENABLED`, `PILOT_OPERATOR_SUB`, `PREVIEW_HMAC_SECRET`; worker `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_SIP_TRUNK_ID`, `ASSEMBLYAI_API_KEY`, `CONVEX_SITE_URL`, `CALLER_ORG`, `CALLBACK_NUMBER`, `SENTRY_DSN`; validation-only bridge `TWILIO_SID`, `TWILIO_CLIENT_SECRET`, `TWILIO_FORWARD_TO`, `TWIML_FORWARD_KEY`, `TEST_LINE_E164`; build-time `JUICE_API_KEY`.

## Security and privacy

- Owner-only call approval, monitoring, audio playback, quote review and pass controls. Editors never receive audio, live turns or unreviewed candidates.
- Audio is served only through a WorkOS-JWT-checked owner route; no raw storage URLs are exposed to the browser. Pass pages refuse telemetry and strip the bearer fragment before paint.
- Worker endpoints require HMAC signatures with nonce replay protection; one call runs at a time; provider spending reserves atomically before use; guest planner is capped, exact-URL and dial-free.
- Sentry sanitizers strip request data, user info, breadcrumbs, stack frames and messages; only allowlisted error code/stage/build/coarse duration survive. Canary tests pass in TypeScript and Python.
- Secret scan of the tracked tree and full git history found **0** current env values. Only `.env.example` is tracked. Details and incident steps: [docs/security.md](docs/security.md).

## Provenance and AI disclosure

- Fresh build: first commit `faa6e3c`, 2026-12-23, during Build Break Week 2. No Chorus code, prompts, assets or databases are reused.
- Built by the founder with an OpenCode coding agent (DeepSeek V4.1) driving implementation, browser verification, deployments and tests. The visual direction came from Juice generation `gen_a-o8g9XIqgyFlSSWP61OfXLm`, extended across screens.
- Runtime AI: Mastra agents with Token Factory `nvidia/Nemotron-3.5-Super-VL` for menu extraction and evidence alignment (optional Gemini fallback when configured), and AssemblyAI for TTS/STT. Question scripts are compiled server-side and bounded.

## Limitations and next steps

- **Real restaurant validation is the next milestone.** The call path is technically complete and rehearsed with simulated staff; real venue authorizations, verified slots, vendor retention clearance and any required review are still needed before live restaurant calls or public examples.
- **No published proof yet.** `/proof` deliberately shows the empty state and the working guest planner. Publication requires a real, non-rehearsal, reviewed check with table-share permission.
- **Pilot auth posture:** AuthKit runs with `devMode` first-party refresh storage for reliable sessions; review production cookie settings before a wider launch.
- **Devices and zoom:** Chromium checks cover desktop, 390px and 320px; physical iOS/Android and pinch zoom are untested. Pinch/zoom and a third-party accessibility audit are future work.
- **Next:** secure real venues and clearances → run five authorized checks and measure answer/usefulness/latency/spend → collect diner and mentor feedback → publish one released real proof.
