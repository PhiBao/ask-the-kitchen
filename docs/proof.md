# Public proof & guest planner

## Current status

**No calls are published.** `/proof` states “No calls published yet.” No fictional testimony, rehearsal quote or simulated staff answer is seeded as a public example. The completed technical rehearsal cannot be published: `proof.publish` rejects any branch marked `rehearsal: true`.

The public page also offers a guest menu planner. It builds questions only, never calls a restaurant, stores no household data and offers no dial controls.

## Publishing a real example (founder only)

Publication is an internal mutation, never a client-callable button:

`internal.proof.publish({ checkId, releaseRef, approvedFields, expiresAt? })`

It requires all of the following:

- the check is `complete` or `partial` with a recorded call end;
- the branch is not a rehearsal branch;
- the check's grant has `allowTableShare: true` and has not been revoked;
- at least one evidence row is reviewed `staffSaid` with a verbatim quote;
- `releaseRef` is a new lowercase slug (`^[a-z0-9][a-z0-9-]{2,63}$`);
- `approvedFields` is a non-empty subset of `branch, call, topics, dishes, questions, sourceExcerpt, staffQuotes, gaps`;
- expiry is in the future and at most 30 days away (default 7 days).

The mutation copies only the reviewed projection into `releases.snapshot`: branch name/address, call end time and timezone, selected topics, chosen dishes with their menu excerpt, exact questions, reviewed `staffSaid` quotes with turn offsets, and explicit gaps for unresolved/conflicting questions. It stores no audio, transcript, account, household, check ID, internal IDs or unreviewed candidate words, and serves no original media. Conflict turns are reduced to the explicit “Conflicting statements” gap.

Withdrawal: `internal.proof.withdraw({ releaseRef })` sets `revokedAt`; the page and HTTP endpoint stop serving it immediately. Expiry is checked on every read and the retention sweep also marks expired releases revoked.

## Read surfaces

- Public page `/proof`: lists active releases and renders the stored snapshot; label says “Previously recorded · not a live call”.
- `GET /proof/<releaseRef>` on the Convex site returns the active snapshot JSON with `cache-control: no-store`, `referrer-policy: no-referrer`, `x-robots-tag: noindex, nofollow`. Unknown, revoked and expired all return 404.

## Guest planner limits and exact URL

- Page offers only `publicBranches`: non-rehearsal branches whose `menuUrl` equals `publicSourceUrl`. The exact registered URL is shown read-only; there is no free-text URL field, upload, phone field, approval or dialing path.
- Browser sends `POST /preview` to the Convex site with `{ branchSlug, url, adultConfirm: true }` (same-origin app only; body capped at 8 KB).
- Server recomputes the branch, rejects mismatches (`invalidUrl`) or rehearsal branches (`notFound`), hashes the forwarded client IP with a server secret and day bucket (never stores the raw IP), and atomically reserves:
  - global cap: **5 guest plans per clock hour** (`guest:hour:<hour>`);
  - per-IP-hash cap: **8 per UTC day** (`guest:day:<day>:<hash>`), when a client IP header exists;
  - shared menu budget reservation (2 cents, 1 unit) before any provider call.
- Provider path uses the existing Firecrawl scrape + Mastra/Token Factory menu extraction on the exact registered URL. Nothing is written to checks/households; the response returns menu items and branch display info only. The browser builds the question sheet locally with the shared compiler. “Change selections” keeps the menu in memory; “Clear menu” or closing the tab discards it.
- Stale guest counters, expired invites/requests and expired releases are reaped by `internal.cleanup.sweep`.
