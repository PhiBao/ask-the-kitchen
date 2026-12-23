# Review record (T21 anti-slop gate)

## Automated (Chromium via Playwright, `pnpm exec playwright test`)

Config: `playwright.config.ts`, `PUBLIC_APP_URL` fallback `https://ask-the-kitchen.vercel.app`, trace off, video off, screenshots off, no credentials, no auth bypass.

11 passing tests in `e2e/public.spec.ts` (run 2026-12-23 against production):

- Home loads, shows the headline, Start a check and Privacy, example sheet says “No call placed.”, no page errors, no horizontal overflow at desktop.
- Home reflows at 390×844 with no horizontal overflow.
- Keyboard Tab order starts at the Ask the Kitchen wordmark with a visible focus outline (≥2px); next stop is a header nav/account control.
- `/proof` shows the honest “No calls published yet.” empty state, has no `tel:` links or “Approve & call”, requires choosing a branch and the adult/processing statement before “Make a question plan” enables, shows the exact registered URL, and has no overflow.
- `/proof` reflows at 390×844.
- `/p/#<invalid>` shows “This pass isn’t available. Ask the sender for a new link.”, leaks no pass words, strips the fragment to `/p`, exposes no site navigation, and has no overflow.
- Invalid `/p` reflows at 390×844.
- Signed-out `/check/<id>` asks “Sign in to open this check.” instead of hitting the error boundary.
- Signed-out `/household` shows the sign-in invitation.
- `/new` Step 1 of 4 renders publicly at 390px with Continue disabled until a branch is chosen and no overflow.
- 320px home and `/proof` remain within the viewport.

## Manually inspected in the OpenCode browser (Chromium desktop, 1519 CSS px viewport)

- Home with a signed-in returning check and the example question sheet.
- `/new` Step 1 (branch cards, step rail, “For this call” sidebar).
- `/check/:id` review phase: Check header, rehearsal notice, reviewed staff quotes, audio player with real 40 s recording, scrub marks/transcript, Called-Ahead Pass panel.
- Pass preview modal, create private link, second-tab read at `/p/#token` (URL replaced with `/p` before paint), copy/share controls, revoke confirm, and live disappearance of the already-open pass tab after revoke.
- `/household` owner view: saved profiles, members, invite action, previous checks.
- `/proof` desktop: empty published state and guest planner (menu read from the real registered Sweetgreen URL, selections, generated question sheet with “Questions only. No restaurant was called.”).

## Unknowns / not verified

- No physical iOS or Android browser was available for this gate; mobile checks use Chromium viewport emulation (390 and 320 CSS px) plus the earlier responsive layouts. Real Safari address-bar/fragment behaviour after open was not observed.
- Browser pinch/200% page zoom was not separately automated; text scaling and 320px reflow are the proxy checks.
- Private authenticated phases are not automated in Playwright because specs must not carry credentials or bypass WorkOS; they were inspected manually and are covered by backend tests.
- Sentry live receipt and a real third-party accessibility audit remain open (see `docs/security.md`).

## Wave 3 recheck (2026-12-23, founder-approved P1/P2 improvements)

- Signed-in `/check/not-a-real-check-id` now renders “This check isn’t available.” with a Start a new check action instead of the global error screen; `checks.get` safely normalizes arbitrary URL ids and returns null for missing/foreign checks (`convex/checks.ts`, covered in `tests/pilot.test.ts`).
- `/new` restores the current draft state (branch, step, chosen dishes, topics, check id) from tab-scoped session storage within the signed-in user key; a branch selection on `/new?fresh=1` survived a hard reload. Explicit Start a new check / Use for a new check links use `?fresh=1`, which clears the saved draft and removes the query parameter.
- `Pass.tsx` now isolates query errors behind a pass-specific boundary that shows the neutral unavailable screen with **Try again** while retaining the token only in memory; offline, popstate, pageshow and expiry paths remain.
- Pass handoff panel expires on a client timer at `endedAt + 2h` instead of relying only on the initial query result.
- Guest planner budget now reserves the last 10 shared menu units for live testing (`convex/budget.ts`, `tests/proof.test.ts`).
- Automated checks after changes: **64 Vitest tests**, **11/11 Playwright** against production, `pnpm build` pass.
- Still open after Wave 3 code pass: real venue validation/public release (P0, founder permissions), Sentry live receipt (P1.3, no DSN/receipt), second rehearsal + external feedback (P1.4, human availability). Sentry/wave 3 recheck not claimed as closed.


## Sentry live receipt (Wave 3, 2026-12-23)

- Frontend: Vite dev server loaded the real `src/monitor.ts` with the configured DSN; `reportError("benign_frontend_probe", { stage: "wave3_recheck", operation: "sentry_receipt", durationMs: 12 })` sent an envelope that Sentry accepted with HTTP 200 and event id `c1736d64cdc349d4ae7e3c077f50a1c4` (`PYTHON-FASTAPI-8`, javascript). Event inspection showed tags only `build, error_code, interface_type, level, operation, stage`, entries only `exception`, no request/user/breadcrumbs/stack.
- Worker: the real `worker/server.py` initializer and `sanitize_sentry_event` sent a benign probe accepted as `PYTHON-FASTAPI-7` (python), event id `daa257da4c2e45a6aa02ebf9b39f6f8e`; tags only allowlisted plus Sentry-added `interface_type`/`level`, exception value `error_code=benign_worker_probe`.
- Vercel env `VITE_SENTRY_DSN` added for production/preview/development as config (public browser DSN by design); Fly `SENTRY_DSN` secret imported without printing. Worker SDK v3 init fixed (unsupported `send_default_pii`; sanitizer preserves event_id/timestamp).
