# Hackathon log

- **Project:** Ask the Kitchen
- **Event:** Build Break
- **What it does:** Calls a participating US restaurant about dishes you choose, then puts staff's exact words about ingredients and shared equipment beside each dish.
- **Live app:** https://ask-the-kitchen.vercel.app
- **Repo:** https://github.com/PhiBao/ask-the-kitchen
- **Frontend:** Vercel
- **Convex deployment:** https://beaming-puma-807.convex.cloud
- **Components:** none
- **Partner stack:** convex, workos, firecrawl, treg, mastra, assemblyai, sentry
- **Design direction:** Juice (`gen_a-o8g9XIqgyFlSSWP61OfXLm`, tryjuice.ai) for the review screen; extended across the app by hand. Juice is a design tool, not a Build Break partner claim.
- **Convex features:** schema, indexes, queries, mutations, actions, internal functions, HTTP actions, scheduled functions, file storage, realtime queries
- **Auth:** WorkOS
- **AI models:** Token Factory `nvidia/Nemotron-3.5-Super-VL` via Mastra (OpenAI-compatible); optional `gemini-3.5-flash-lite` path if a Google key is configured
- **Started:** 2026-12-23T03:40:00Z
- **Last updated:** 2026-12-23T06:50:00Z

## Partner evidence

- **Convex:** schema and indexes (`convex/schema.ts`), auth-scoped queries/mutations (`convex/household.ts`, `convex/checks.ts`), public actions (`convex/menus.ts`), internal scheduled dispatch (`convex/dispatch.ts`, `convex/jobs.ts`), HTTP worker endpoints and protected media (`convex/http.ts`), file storage (`convex/menus.ts`, `convex/jobs.ts`), realtime UI queries (`src/New.tsx`, `src/Check.tsx`)
- **WorkOS:** AuthKit sign-in, Convex auth config, household membership (`convex/auth.config.ts`, `convex/convex.config.ts`, `src/main.tsx`, `convex/household.ts`, `convex/http.ts` JWT verification for media)
- **Treg:** branch identity lookup before menu reading (`convex/providers.ts`, `convex/model.ts`)
- **Firecrawl:** registered menu URL scrape (`convex/providers.ts`)
- **Mastra:** menu extraction and evidence alignment agents with structured output (`convex/model.ts`)
- **AssemblyAI:** streaming STT and TTS in the consented call interview (`worker/transport.py:231,480-481`, `worker/interview.py`)
- **Sentry:** the React and worker allowlist sanitizers and init live in `src/monitor.ts:24-93` and `worker/server.py:37-108`; canary tests pass (`tests/privacy.test.ts`, `worker/tests/test_privacy.py`). Live benign probes through those modules were accepted by Sentry: frontend event `c1736d64cdc349d4ae7e3c077f50a1c4` → `PYTHON-FASTAPI-8` (javascript), worker event `daa257da4c2e45a6aa02ebf9b39f6f8e` → `PYTHON-FASTAPI-7` (python); only allowlisted tags/exception code present, no request/user/breadcrumbs/stack.
- **Configured outside the repo, not claimed yet:** Photon provides the voice number and SIP trunk configured in LiveKit Cloud (`LIVEKIT_SIP_TRUNK_ID`), but no Photon SDK/API call exists in source yet. Sentry capture and the optional Google model fallback are not yet proven in code paths and are not listed in the partner stack.

## Log

### before Build Break
No Ask the Kitchen work existed before Build Break. The same founder built Chorus in Week 1; no Chorus code, assets or deployments are reused here.

### 2026-12-23 - faa6e3c
Started a new Week 2 repository for Ask the Kitchen with environment names only and a redacted build-log placeholder.

### 2026-12-23 - e1655b8
Deployed a Vite/React shell to Vercel with a Convex health query on a new production deployment.

### 2026-12-23 - f0cc1ca
Added the consent-first SIP transport module with keypad consent gate tests (no inbound audio before keypad 1; key 9 decline; timeout).

### 2026-12-23 - 6f3174e
Defined the shared domain (topics, stages, question compiler) and the full Convex schema with indexes.

### 2026-12-23 - d733ba2
Bound WorkOS AuthKit identity to households, with membership, invites, saved topic sets and consent-gated creation.

### 2026-12-23 - d93d683
Added pilot gating, budgets, branches and check lifecycle (create, menu, select, cancel, delete) with tests.

### 2026-12-23 - 32cbfb1
Implemented real menu reading with Treg branch lookup, Firecrawl URL scrape and Mastra structured extraction via Token Factory (Gemini optional fallback); verified against a real public menu.

### 2026-12-23 - cac6046
Built the bounded in-memory phone interview state machine and tests (overlap invalidates answers, withdrawal wipes data, watchdog, disconnect).

### 2026-12-23 - 4314aaf
Authenticated worker control server: HMAC request signing, nonce replay guard, single-call gate, Fly Dockerfile and app; health live on Fly with scale-to-zero.

### 2026-12-23 - 3122eff
Dispatch at most once: authorize/cancel, worker claim, ordered events, audio upload, status polling and watchdog.

### 2026-12-23 - b1d3878
Anchored staff words: alignment action, exact-quote validation, owner review (candidate → staffSaid), protected media handler verifying WorkOS JWTs.

### 2026-12-23 - working tree (continued)
Live consent transport probe passed with a consenting founder phone via the Twilio validation bridge: real outbound call through Photon SIP/LiveKit, AssemblyAI TTS prompt, keypad `1` captured and accepted; timer now starts after prompt playout (`worker/transport.py`, `worker/tests/test_transport.py`). Added validation-only `/twiml/forward` in the worker and a clearly labelled rehearsal branch mode (Treg match skipped only for `rehearsal: true` branches; the check page labels it "Technical rehearsal · simulated staff, not a restaurant"). Honest scope: this is a technical rehearsal, not restaurant validation.

### 2026-12-23 - working tree
Working browser flow: four-step new-check wizard (branch, photo or registered URL menu, dishes, topics), check page with plan approval, live turns, owner audio review and unresolved-first evidence rendering. No restaurant has been called yet; pilot calling stays blocked until founder grants and a verified test line exist.

### 2026-12-23 - 36c4916, b8c5d91
End-to-end technical rehearsal on the labelled simulated branch (`rehearsal-kitchen`, founder phone via validation-only Twilio bridge; not a restaurant, not validation): menu URL read 10 dishes, owner approved one dish × two topics, consent keypad `1` accepted, two questions asked, both spoken answers captured as usable turns, audio uploaded (40.48 s WAV), evidence alignment produced two verbatim candidates, owner confirmed both in the browser with working audio playback/seek, and the check finished as `complete`. Rehearsal surfaced and fixed: long disclosure with callback number read aloud, consent-press timing, `CancelledError` skipping audio upload/end, watchdog reschedule, stale permits, keypad tone treated as an answer that shortened listening, and review never finalising stage. Documented in `docs/spike.md` and `docs/validation.md`; T14 real-restaurant validation remains blocked and not claimed.


### 2026-12-23 - d886c87
Rebuilt the frontend on the Juice design direction (`gen_a-o8g9XIqgyFlSSWP61OfXLm`): warm paper/ink palette, Tinos/Arimo self-hosted, masthead/footer, home returning state, 4-step wizard, check plan/call/review phases, real custom audio player, household page, proof page and standalone pass sheet. Fixed the bare left-aligned “Loading check…” state with a proper page loading panel. Added owner-only Called-Ahead Pass preview, fragment-token creation/read/revoke/rotation with hash-only storage; verified in browser create → second tab → revoke live disappearance.

### 2026-12-23 - 931ab30
Added household invite single-use/approval/remove/leave controls with fragment transport and tests; added public proof release gating (rehearsal branches can never publish), hash/snapshot-only storage, `/proof/<ref>` HTTP read, and a guest menu planner via `POST /preview` with exact registered URL, adult affirmation, keyed daily IP hash, 5/hour global and 8/day per-IP caps. Verified guest plan against the real registered Sweetgreen menu (10 dishes) in production.

### 2026-12-23 - 6396ae8
Added paired-slip favicon/PNG fallbacks and neutral metadata; Sentry allowlist monitor + worker sanitizer and canary tests; secured the validation-only `/twiml/forward` bridge behind a per-deployment key after finding it exposed the private number publicly; added Playwright public/mobile/pass/guest-planner/keyboard checks and recorded manual review and unknowns. Real-restaurant validation (T14) remains blocked; all live call evidence so far is the labelled simulated rehearsal.


### 2026-12-23 - Sentry integration receipt
Wired the provided Sentry DSN (local env) to Vercel as `VITE_SENTRY_DSN` (production/preview/development config) and to Fly worker as `SENTRY_DSN`; fixed worker SDK v3 init (unsupported `send_default_pii`, preserved event_id/timestamp). Benign frontend and worker probes were accepted by Sentry and inspected: only allowlisted fields, no request/user/breadcrumbs/stack. Issues `PYTHON-FASTAPI-8` / `PYTHON-FASTAPI-7`; docs/security.md, README and partner map updated. This closes W3-03/P1.3.
