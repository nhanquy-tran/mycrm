# Design: colleague guard

## Decisions a builder could get wrong

- **Domain is never identity.** The guard only blocks; it never says "same person". A pair is blocked when the normalised address sets are disjoint and an address in A and one in B share the part after `@`. A shared address is not blocked here; whether to suggest a merge is US-0402's call.
- **Free mail counts.** `a@gmail.com` and `b@gmail.com` are blocked too; the guard does not use `isFreeMailDomain`.
- **Normalise** each address (trim, lower-case) as `resolveParticipant` does. An address without exactly one `@`, or with an empty part, gives `{ blocked: true, reason: "invalid_address" }` (fail closed: no merge on data we cannot read). It never throws.
- **Empty list** on either side gives `{ blocked: false }`: nothing says they are colleagues; US-0402 needs its own evidence.
- **Resolver:** no code change beyond US-0401; the scenarios pin it. If one fails, fix `resolveParticipant` so display name and company membership never select an existing contact; only the email identity or a `contacts.email` match does.
- Pure function: no database, no model, no logging of addresses.

## Failure modes

- Malformed address: `blocked: true`, reason `invalid_address`; nothing thrown or written.
- The guard calls no external service or store. Resolver failures are unchanged from US-0401 (thrown, rolled back, mail held).

## ADR impact

Follows ADR-0004 (no guess becomes a merge) and ADR-0005 (merges are `suggest`). No new or changed ADR.

## Order

Depends on #73 (US-0401) because the scenarios call `resolveParticipant`. US-0402 will call `colleagueGuard`; it is not a dependency here.
