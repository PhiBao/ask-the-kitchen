# Ask the Kitchen

**Ask about the dish. Ask about the fryer.**

- **Live app:** https://ask-the-kitchen.vercel.app
- **Public repo:** https://github.com/PhiBao/ask-the-kitchen
- **Build log:** [hackathon.md](hackathon.md)
- **Data-flow diagram:** [docs/flow.svg](docs/flow.svg) — when audio starts and who can read what
- **Status:** Build Break Week 2 pilot. **No real-restaurant validation has been done yet.** One complete technical rehearsal used a labelled simulated-staff branch; real calling remains blocked on written venue authorizations (see [docs/validation.md](docs/validation.md)).

Ask the Kitchen prepares a dish-specific ingredient and shared-equipment question sheet from a restaurant menu, calls a **participating** US restaurant only after the household owner approves the exact questions, records the call only after the staff member presses `1`, and puts staff's exact words beside each dish for the owner to check against the audio. The result is a private, expiring **Called-Ahead Pass** for the table.

It is a record of a conversation, not an assessment of food. There are no “safe to eat” verdicts, scores, rankings, inferred absences, or green/red dish ratings. Both affirmative and negative staff words use the same ink; unresolved questions stay visible as gaps.

## Try it in 60 seconds (no setup)

1. Open https://ask-the-kitchen.vercel.app — read the example question sheet on the right and choose **Start a check** (or **Sign in** to save a private household).
2. **Try a menu without calling:** open **Examples** → choose a registered public menu → tick the adult/processing statement → **Make a question plan** → choose 1–3 dishes and 1–3 topics → **Make a question plan** to see the exact question sheet. This sends no call and stores no plan.
3. **See the reviewed-call design:** sign in with the founder's WorkOS account and open the completed technical rehearsal in **Household → Previous checks → Complete**. It is labelled *Technical rehearsal — simulated staff (not a restaurant)*. The owner can listen to the real rehearsal audio, preview the called-ahead pass, create a private `#fragment` link, open it in another tab, and revoke it live. Demo branches (Sweetgreen, Chipotle) are menu-planning only and have no calling permits.

### Public proof links first

- **Published calls:** https://ask-the-kitchen.vercel.app/proof — currently **“No calls published yet.”** No fictional testimony is seeded; a release is only possible from a real, non-rehearsal, reviewed call with `allowTableShare` permission (`docs/proof.md`).
- **Guest planner:** same page, “Plan questions from a menu” — questions only, no dialing, no household memory, server-enforced limits.
- **Validation record:** [docs/validation.md](docs/validation.md) · **Rehearsal notes:** [docs/spike.md](docs/spike.md) · **Security:** [docs/security.md](docs/security.md) · **Review record:** [docs/review.md](docs/review.md).

## What it is and who it is for

A diner or caregiver planning a meal may have one hand on a phone, an unfamiliar menu, and another household member joining later. Existing menu scanners stop at “confirm with staff”; this pilot does the phoning and preserves the evidence boundary: the diner's question, staff's exact reply, and what was not answered.

- **Diner-side question sheet:** up to 3 dishes × 1–3 topics from Milk, Egg, Fish, Shellfish (crustaceans), Tree nuts, Peanut, Wheat, Soy, Sesame, and separately Gluten (never substituted for wheat). Two fixed lanes per dish: **Ingredients** and **Shared equipment / cross-contact**.
- **Consent-first call:** short AI disclosure, keypad `1` before any audio subscription/recording/transcription, keypad `9` or “stop” to decline/withdraw, bounded in-memory recording, no free-form model speech.
- **Owner-reviewed evidence:** alignment may only return an exact full finalized turn for the right question; the owner listens and confirms **Matches the audio** or **Leave unresolved**; conflicts and silence are explicit gaps.
- **Called-Ahead Pass:** owner previews the exact redacted recipient view, creates a single-use-time private link (`/p/#<token>`), shares/copies it, rotates or revokes it; expires 2 hours after call end and cannot be extended by reissuing.
- **Household:** short topic profiles (Set 1–5, no names/diagnoses), shared draft checks, one-use editor invites with owner approval, member removal, and dated history.

## How it works

```
Vercel SPA (Vite + React 19 + TypeScript)
   │  WorkOS AuthKit sign-in; Convex realtime queries
   ▼
Convex prod (schema, authz, budgets, dispatch, storage, HTTP routes, crons)
   │  signed HTTPS /calls, /worker/event, /worker/audio
   ▼
Fly worker (Python 3.12, FastAPI, LiveKit Agents, AssemblyAI STT/TTS)
   │  LiveKit SIP trunk (Photon number configured outside the repo)
   ▼
Participating restaurant phone (rehearsals: validation-only Twilio bridge → founder phone)
```

The one SVG that answers **when the phone starts sending audio and who can read what** is [docs/flow.svg](docs/flow.svg).

- **Audio gate:** before keypad `1` the worker only listens for DTMF. After `1`, it subscribes to the staff track, records bounded PCM, streams to AssemblyAI STT and runs the approved script. `1`/`9` handling, overlap/noise rejection and bounded state tests live in `worker/transport.py`, `worker/interview.py` and `worker/tests/`.
- **Speech:** AssemblyAI TTS reads the short disclosure and exact approved questions only; AssemblyAI realtime STT produces turns; there is no generative voice improvisation.
- **Review and pass:** Convex schedules alignment after a valid audio upload + ended event; exact quote validation + owner review + pass/proof mutations are in `convex/evidence.ts`, `convex/passes.ts`, `convex/proof.ts`.
- **Retention:** drafts 24h; photos/audio 24h; checks 7 days; expired/revoked passes/releases stop reading immediately; cleanup queue with backoff (`convex/cleanup.ts`, `convex/crons.ts`).

### Partner evidence map (exact files/lines)

| Partner / tool | Why it is used | Source evidence |
|---|---|---|
| **Convex** | Realtime UI, authz, atomic dispatch, budgets, storage, HTTP endpoints, crons, pass/proof stores | `convex/schema.ts:1-230`, `convex/checks.ts`, `convex/dispatch.ts`, `convex/jobs.ts`, `convex/evidence.ts`, `convex/passes.ts`, `convex/proof.ts`, `convex/http.ts:1-350`, `convex/cleanup.ts`, `convex/crons.ts` |
| **WorkOS AuthKit** | Sign-in, JWT verification for media, household member guards | `src/main.tsx:189-193`, `convex/auth.config.ts`, `convex/household.ts`, `convex/access.ts`, `convex/http.ts:161,234` |
| **Firecrawl** | Scrapes the registered public menu URL into markdown | `convex/providers.ts:72-86` (`scrapeMenu`), called by `runMenu` (`:88`) and `runPreview` (`:157`) |
| **Treg** | Branch identity lookup before menu reading on real branches | `convex/providers.ts:40-70` (`pickMatchingPlace`, `lookupBranch`), `:103` |
| **Mastra** | Structured menu extraction and evidence alignment agents | `convex/model.ts:2,80-124,136-170`; `convex/menus.ts:128-170`; `convex/evidence.ts` scheduling |
| **AssemblyAI** | Real-time STT and script TTS in the consented call | `worker/transport.py:231,480-481`, `worker/interview.py` |
| **Photon** | Voice number/SIP trunk configured in LiveKit Cloud; **no Photon SDK call in the repo** | `worker/transport.py:152,214` via `LIVEKIT_SIP_TRUNK_ID`; not counted as a code integration |
| **Sentry** | Error capture with allowlist-only sanitizer, live frontend + worker receipt verified | `src/monitor.ts:24-93`, `worker/server.py:37-108`, `tests/privacy.test.ts`, `worker/tests/test_privacy.py`; benign probes accepted by Sentry: frontend event `c1736d64cdc349d4ae7e3c077f50a1c4` (`PYTHON-FASTAPI-8`, javascript) and worker event `daa257da4c2e45a6aa02ebf9b39f6f8e` (`PYTHON-FASTAPI-7`, python), allowlisted fields only |
| **Juice** (design tool, not a Build Break partner) | Design direction for the core review screen, extended across screens | Generation `gen_a-o8g9XIqgyFlSSWP61OfXLm` (2026-12-23), see `hackathon.md`; fonts are self-hosted Tinos/Arimo |
| **Twilio** (validation only) | Forwards consenting rehearsal calls to the founder's phone; not a product dependency | `worker/server.py` `/twiml/forward` (gated by `TWIML_FORWARD_KEY`), not listed in Partner stack |

## Real vs simulated evidence

| Evidence | What it is | Counts as validation? |
|---|---|---|
| Technical rehearsal 2026-12-23 (`check jh73wzdqdx9y63y0x0tdp8y7j18mnn4y`) | Labelled branch `rehearsal-kitchen`; consenting founder phone answered as simulated staff via validation-only Twilio bridge; menu URL → 10 dishes → 1 dish × 2 topics → disclosure → keypad `1` → two answers → 40.48 s WAV → exact candidates → owner confirmed → `complete` → private pass created/opened/revoked | **No.** Simulated staff, not a restaurant |
| Earlier rehearsal attempts | Consent/timing/worker bugs found and fixed; refusals/withdrawals/cancellations retained in household history | **No** |
| Guest planner smoke 2026-12-23 | Real registered `sweetgreen.com/menu` read 10 dishes through Firecrawl + Mastra/Token Factory via `POST /preview`; plan built locally | **No.** Planning only, no call |
| Real restaurant checks (T14) | **Not run.** Needs written authorizations for 5 opted-in US venues, verified slots/test line, vendor retention clearance and any required review | Blocked |

No restaurant has been contacted. No public proof has been published. See [docs/validation.md](docs/validation.md) and [docs/demo.md](docs/demo.md).

## Demo script (no video)

1. Home: headline, example two-line question sheet (“No call placed.”), returning-check card for signed-in owners.
2. `/new`: branch → menu source (photo or registered URL) → dish confirmation (“Name matches the menu”) → topics → review questions.
3. `/check/:id` plan: exact disclosure + two lanes per dish, authorized slot, two consent acknowledgements, **Approve & call** only by the owner. Call phase shows event-backed status, finalized turns labelled “Unreviewed transcript”, Stop call. Review phase shows exact candidate quotes, real audio player with transcript/seek, **Matches the audio** / **Leave unresolved**, and the pass panel.
4. Pass: preview modal (exact redacted recipient view) → create private link → copy/share → open in second tab at `/p/#<token>` (fragment removed from the address bar) → revoke → second tab shows neutral “This pass isn’t available.”
5. `/proof`: honest “No calls published yet.” + guest planner questions-only flow.
6. `/household`: profiles, one-use invite, pending approval/remove/leave, dated previous checks.

No video is produced (event rules and founder instruction).

## Local development and deployment

Requirements: Node ≥ 24, pnpm, Python 3.12 for the worker, existing Convex/WorkOS/Vercel/Fly CLIs. Copy `.env.example` to `.env.local` and fill values; **never commit values**.

```bash
pnpm install
pnpm test                     # Vitest (Convex logic, passes, proof, household, privacy, ...)
worker/.venv/bin/python -m pytest worker/tests -q   # Python worker tests
pnpm build                    # tsc --noEmit + vite build
pnpm exec playwright test     # public/mobile/a11y gate (PUBLIC_APP_URL overrides live URL)

# Deploy (from repo root):
npx convex deploy
npx vercel deploy --prod
# Worker:
cd worker && fly deploy --config fly.toml --dockerfile Dockerfile --remote-only
```

Environment names only are listed in [.env.example](.env.example): browser (`VITE_CONVEX_URL`, `VITE_CONVEX_SITE_URL`, `VITE_WORKOS_CLIENT_ID`, `VITE_WORKOS_REDIRECT_URI`, `VITE_SENTRY_DSN`, `VITE_BUILD_ID`), Convex (`WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `TOKENFACTORY_API_KEY`, optional `GOOGLE_GENERATIVE_AI_API_KEY`, `TREG_API_KEY`, `FIRECRAWL_API_KEY`, `WORKER_URL`, `WORKER_SHARED_SECRET`, `APP_ORIGIN`, `PILOT_ENABLED`, `PILOT_OPERATOR_SUB`, `PREVIEW_HMAC_SECRET`), Fly worker (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_SIP_TRUNK_ID`, `ASSEMBLYAI_API_KEY`, `CONVEX_SITE_URL`, `CALLER_ORG`, `CALLBACK_NUMBER`, `SENTRY_DSN`), validation-only local bridge (`TWILIO_SID`, `TWILIO_CLIENT_SECRET`, `TWILIO_FORWARD_TO`, `TWIML_FORWARD_KEY`, `TEST_LINE_E164`), and build-time design tool (`JUICE_API_KEY`).

## Security and privacy

- Owner-only: approve/monitor calls, audio playback, quote review, pass issue/revoke. Editors never receive audio, unreviewed turns or call controls. Camera/menu/photo inputs stay private; audio is served only through a WorkOS-JWT-checked owner route, never as a public storage URL.
- Pass tokens: 32 random bytes, SHA-256 hash persisted, raw token returned once, fragment stripped with `history.replaceState`, cleared offline/popstate/back-forward/expiry/revocation, no telemetry on `/p`.
- Worker endpoints require HMAC-signed requests with nonce replay protection and a single global call slot; provider calls reserve budgets atomically before use; guest planner is capped and exact-URL only.
- Sentry events pass a strict allowlist sanitizer; canary tests in both TS and Python prove no transcript/URL/request/user/stack text survives. A benign frontend and worker probe were each accepted by Sentry with only allowlisted tags/exception code (event IDs in the partner evidence table). The validation-only bridge now fails closed without a per-deployment key.
- Details, findings fixed, open items and incident steps: [docs/security.md](docs/security.md).

## Provenance and AI disclosure

- Fresh repository created during Build Break Week 2 (first commit `faa6e3c`, 2026-12-23). No Chorus code, prompts, assets, deployments or databases are reused. No project-specific source existed before the build window.
- Implemented by the founder with an OpenCode coding agent (DeepSeek V4.1) driving local tools, browser verification, deployments and tests. AI design direction from Juice (`tryjuice.ai`, generation `gen_a-o8g9XIqgyFlSSWP61OfXLm`) was used for the frontend rebuild (layout, type, colour system); the rest of the screens extend that system.
- Runtime AI: Mastra agents with Token Factory `nvidia/Nemotron-3.5-Super-VL` (optional Gemini fallback path when a Google key exists) for menu extraction and evidence alignment; AssemblyAI for TTS/STT. No generative call speech; scripts are compiled server-side and bounded.
- No account credentials, API keys, raw transcripts, audio, private pass tokens or personal data are committed. `.env.example` contains names only. A redacted secret scan is recorded in [docs/access.md](docs/access.md).

## Limitations and roadmap

- **No real-restaurant validation**; T14 remains blocked on signed venue authorizations, verified slots/line, vendor retention clearance and any required review. This is the main gap and is not masked by the rehearsal.
- **No published proof** yet; `/proof` deliberately shows the empty state and guest planner only. Publication requires a real, non-rehearsal, reviewed complete check with table-share permission and a founder release (`docs/proof.md`).
- **AuthKit `devMode`** first-party refresh-token storage is a pilot trade-off for reliable sessions; review cookie settings before wider launch.
- Physical iOS/Android browsers, pinch zoom, qualified legal/privacy review and a third-party accessibility audit were not done; see [docs/review.md](docs/review.md).
- Next: secure real venues & clearances → run five authorized checks → collect diner/mentor feedback and reconcile spend → publish one released real proof → production auth/telemetry hardening.
