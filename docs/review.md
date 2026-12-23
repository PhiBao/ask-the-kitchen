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
