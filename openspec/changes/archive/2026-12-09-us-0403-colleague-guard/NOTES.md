# Notes: us-0403-colleague-guard

## Summary
- Implemented `colleagueGuard` (pure) in `colleague-guard.ts`: normalises (trim, lower-case), any malformed address gives `invalid_address`, an empty side or a shared address is not blocked, disjoint address sets sharing a domain (free mail included) give `colleagues`.
- `resolveParticipant` unchanged; ENT-22..24 in `colleagues.test.ts` already pass against it.
- Verified by `colleague-guard.test.ts` (ENT-20, ENT-21) and `colleagues.test.ts` (ENT-22..24).

## Docs to update
None.
