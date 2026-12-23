# Access report and repository checks

Recorded 2026-12-23 for the Gate 3 draft. No secrets, raw tokens, transcripts or private links are included.

## Public links (work logged out)

| Surface | URL | Observed |
|---|---|---|
| Live app | https://ask-the-kitchen.vercel.app | HTTP 200, app renders home, example sheet, Sign in; Playwright desktop/390/320 checks pass |
| Public repo | https://github.com/PhiBao/ask-the-kitchen | Public main branch, meaningful history, README/hackathon/.env.example/docs present |
| Proof / guest planner | https://ask-the-kitchen.vercel.app/proof | Shows “No calls published yet.” + guest planner; no dial controls; guest smoke returned 10 dishes from the registered Sweetgreen menu |
| Privacy | https://ask-the-kitchen.vercel.app/privacy | Renders data-handling notes without login |
| New check (public step 1) | https://ask-the-kitchen.vercel.app/new | Renders branch choices and sign-in notice; Continue disabled until a branch is selected |
| Household (logged out) | https://ask-the-kitchen.vercel.app/household | Invites sign-in; no household data exposed |
| Invalid pass | https://ask-the-kitchen.vercel.app/p/#invalid... | Neutral “This pass isn’t available.”, fragment stripped to `/p` |
| Convex site health | https://beaming-puma-807.convex.site/health | `{"ok":true,"stage":"live"}` |
| Worker health | https://ask-the-kitchen-worker.fly.dev/health | `{"ok":true,"busy":false}` |
| Validation bridge without key | https://ask-the-kitchen-worker.fly.dev/twiml/forward | 404, empty body (private forwarding number not exposed); wrong key 404; only the Twilio webhook holds the key |

Private routes (`/check/:id` signed in, owner review, pass creation) require the founder WorkOS account and were verified in the signed-in OpenCode browser, not via a logged-out link.

## Redaction scan (values never printed)

- Scanned tracked working-tree files and full git history against all non-empty values from local env files and against token-like patterns; results are summarized without values.
- Tracked env files: only `.env.example` (names only). `.env.local` and bridge key files are ignored/untracked.
- No audio, photos, pass tokens, invite tokens, API keys, refresh tokens or raw transcripts are committed. The rehearsal check and pass live only in Convex; docs record only sanitized timings/IDs and simulated-staff labels.
- Secret scan log (2026-12-23): 102 tracked files and the full git history (`git log -p --all`, ~819k chars) were scanned against current env values without printing them: **0 tracked-file hits, 0 history hits**. Token-like pattern scan matched only false positives (`task-specific` in docs, `ask-the-kitchen` in `worker/fly.toml`). Only `.env.example` is tracked.

## Build / deploy state

- App code at the UI/telemetry review: commit `6396ae8`; Wave 3 recovery/budget/pass-expiry improvements committed at `5f49512`; Sentry client/worker wiring and SDK v3 fix at `c1f0d26` (Vercel production deployed with `VITE_SENTRY_DSN`; Convex prod updated; worker Fly v12 with bridge-key gate + live Sentry receipt).
- Tests after Wave 3 improvements: `pnpm test` = 64 Vitest pass, `worker/.venv/bin/python -m pytest worker/tests -q` = 33 pass; `pnpm build` passes; `pnpm exec playwright test` 11/11 pass.
- Gate 2.5 review and Wave 3 decision/recheck: `PRODUCT_REVIEW.md`; Sentry live receipt verified (issues `PYTHON-FASTAPI-8` / `PYTHON-FASTAPI-7`); Gate 3 draft held until Gate 3A.
- Final Gate 3 head/rev is recorded in the external submission draft (`~/common/discovery/buildbreak-week-2/build/submission/SUBMISSION.md`); nothing has been submitted to the event platform.
