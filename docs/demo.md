# Demo and rehearsal notes (T22)

## Two truthful paths to show

1. **Public, no login (about 60 seconds):** `/` → **Start a check** or **Examples**. On `/proof`, the left column truthfully says “No calls published yet.” On the right, pick a registered public menu, tick the adult/processing statement, **Make a question plan**, choose up to 3 dishes and 1–3 topics, **Make a question plan**, and show the generated question sheet ending with “Questions only. No restaurant was called.” **Change selections** keeps the menu in memory; **Clear menu** discards it.
2. **Private owner path (signed in):** `/new` (branch → menu → confirm dishes → topics) → `/check/:id` plan (exact disclosure + questions; approval only with founder permit) → call/review phases → completed rehearsal check `jh73wzdqdx9y63y0x0tdp8y7j18mnn4y` → listen to 40.48 s audio, seek from quotes, preview Called-Ahead Pass, create private link, open `/p/#<token>` in a second tab (fragment removed), revoke, see the open pass clear live.

## What was actually run

| Run | Date | Result | Scope / limits |
|---|---|---|---|
| Consent probe via Twilio bridge → founder phone | 2026-12-23 | `decision=consented`, 27.29 s, DTMF `1` captured | No recording in probe; earlier keypad-during-prompt run timed out and was fixed |
| Rehearsal attempts 1–3 | 2026-12-23 | First stranded in `interviewing` after questions; second refused; third captured only a keypad tone because of noise/grace bug | Bugs fixed (cleanup/audio upload, consent timing, noise handling); all kept in household history, none counted as validation |
| **Technical rehearsal (full path)** | 2026-12-23 06:08–06:10 UTC | **Complete**: keypad `1` consent at 06:09:23, Q1 turn 06:09:37 “The pesto vinaigrette contains sesame.”, Q2 turn 06:09:56 “The dressing is mixed with utensils also used for peanut dishes.”, ended 06:10:04, 40.48 s WAV uploaded, 2 candidates → owner confirmed both → `complete` | **Simulated staff via labelled `rehearsal-kitchen` branch; not a restaurant, not validation.** Menu URL read 10 dishes; Topics Peanut + Sesame; one dish Chicken Pesto Parm |
| Pass verification | 2026-12-23 | Preview → create → second tab reads redacted pass at `/p/#<token>` → URL becomes `/p` → revoke → prior tab shows neutral unavailable | Rehearsal pass, clearly labelled; expires 2 h after call end; never publishable as proof |
| Guest planner smoke | 2026-12-23 | `POST /preview` read real registered sweetgreen.com/menu (10 dishes); browser built questions for Chicken Pesto Parm + Peanut with “No restaurant was called.” | Questions only; no dialing |
| Real restaurant checks (T14) | — | **Not run** | Blocked on founder-written authorizations, venues/slots, vendor retention clearance, counsel; no restaurant contacted |
| Diner and mentor feedback | — | **Not collected** | No external participants were available or contacted; nothing invented |

## Feedback received and changed

- **Founder (n=1, builder):** “the voice is too long, mostly audience will close when they hear it, don't repeat the voice number” → spoken disclosure cut to two sentences: AI identity + purpose, `Press 1` for recording/transcription consent, `Press 9` to decline; callback number removed from speech and kept only in written records. The written prompt on the check page matches.
- **Founder (n=1):** pressing `1` when hearing “Press 1” did not reach the gate → gate now listens during playout, starts the 15 s window after playout and ends immediately on hang-up; reliable action is wait for prompt end then press 1. A keypad tone no longer counts as an answer.
- **Founder (n=1):** the bare left-aligned “Loading check…” and overall UI were sloppy → rebuilt the frontend from the Juice design direction (`gen_a-o8g9XIqgyFlSSWP61OfXLm`) with proper page loading panels, consistent paper/ink design system across home, wizard, check, pass, household, proof and privacy; Playwright mobile/keyboard checks pass.

These are builder/founder observations, not diner or mentor validation. Denominators: 1 founder, 0 external diners, 0 mentors.

## Latency observations from the rehearsal (single run, small n)

- Request approved 06:08:49 UTC → worker claim/`dialing` 06:08:52 (~3 s).
- `dialing` 06:08:52 → `answered` 06:09:23 = 31 s (includes Twilio bridge ringing/waiting for the human to answer; not a phone-tree latency benchmark).
- `answered`/disclosure → consent accepted 06:09:23 (keypad captured immediately after short prompt; same timestamp at second resolution).
- Q1 final turn 14 s after call start; Q2 final turn 33 s after call start; ended 06:10:04 (~41 s call).
- Audio upload + alignment reached `reviewAudio` before the next database poll; owner review completed and stage `complete`.
- Menu read timing through the UI was roughly 15–25 s per attempt on cold model paths (informal observation; not instrumented in production). No latency SLO is claimed.

## Gaps

- Only one full end-to-end rehearsal; T22 asked for two. The earlier attempts were incomplete and are not counted as full rehearsals.
- No external diner/caregiver or Convex/voice mentor feedback; no five-venue validation; no published proof; no spend reconciliation.
- No video or submission media produced.
