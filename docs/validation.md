# Validation record

## Status

**No real-restaurant validation has been performed.** The five-venue pilot in T14 remains blocked on written authorizations, verified venues, vendor retention clearance and any required review. Nothing in this file is published proof or a claim about a real restaurant's food.

## Technical rehearsal (2026-12-23)

- **What it was:** an end-to-end technical rehearsal on the explicitly labelled simulated branch `rehearsal-kitchen` ("Technical rehearsal — simulated staff (not a restaurant)"). The consenting participant was the founder answering their own phone through the validation-only Twilio bridge. This is not an opted-in restaurant, volunteer staff or production validation (T14 explicitly forbids substituting volunteers impersonating staff).
- **What was exercised:** real menu URL reading; question compilation; owner approval with exact plan and sharing consent; Photon/LiveKit SIP dial; short spoken disclosure; keypad `1` consent; AssemblyAI TTS + realtime STT; two bounded questions; full audio recording; signed upload; event ordering; evidence alignment with exact verbatim validation; owner audio review; final `complete` stage.
- **Observed outcome:** both rehearsed questions were answered and captured as usable turns; both alignment candidates were confirmed by the owner; audio played and seeked; check stage `complete` (see `docs/spike.md` for timings and check ID).
- **Bugs fixed as a result:** overly long disclosure, consent prompt timing, worker cleanup swallowing audio upload/end, watchdog rescheduling, stale permit list, keypad-tone noise shortening the listening window, and missing review finalisation.
- **Not covered / not claimed:** real restaurant participation, real staff answers, five-check success threshold, production provider retention clearances, final spend reconciliation, published proof, pass handoff (T15+), or any food-safety conclusion.

## Pilot threshold (not yet run)

Per PRODUCT: five authorized production checks, all counted; pass requires ≥4 answered and ≥3 usable with zero misattributed claims, otherwise stop. Results will be recorded only as aggregated outcomes with spend reconciled; audio stays private.

## Build continuation after the rehearsal (2026-12-23)

No real venue authorization was available, so T14 remains **blocked**, not simulated as success. Building continued with clearly bounded substitutes:

- Private pass flow exercised on the completed **rehearsal** check only, labelled as simulated staff and never publishable as proof (`convex/proof.ts` rejects rehearsal branches).
- Guest planner smoke-tested against the real registered Sweetgreen public menu (Firecrawl + Mastra/Token Factory via `POST /preview`); questions only, no call.
- No public proof was seeded or published. `/proof` shows “No calls published yet.” No diner or mentor feedback was collected; the only feedback was from the founder/builder and is recorded in `docs/demo.md`.
- This is explicitly **not** a substitute for restaurant validation (TASKS T14 forbids substituting volunteers/simulated staff). It does not meet the 5-venue threshold.
