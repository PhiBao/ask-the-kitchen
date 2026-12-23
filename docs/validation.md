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
