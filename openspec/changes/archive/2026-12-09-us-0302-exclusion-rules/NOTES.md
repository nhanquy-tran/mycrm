# Notes: us-0302-exclusion-rules

## Summary

- Migration `0026_capture_exclusions.sql`: table, kind check, unique rule, forced RLS, select/insert/delete policies, audit trigger.
- `exclusion-store.ts` (`pgExclusionStore`) and `exclusions.ts` (`exclusionRoutes`) in the capture capability; `captureExclusions` is an optional `Deps` key that defaults to `pgExclusionStore(pool)`.
- Web: `createExclusionsApi`, `ExclusionsPage`, `/exclusions` route and header link (admin, member).
- Verified: CAP-10 to CAP-12 by `exclusions.db.test.ts` (real Postgres), CAP-13 to CAP-16 by `exclusions.test.ts`, CAP-17 by `ExclusionsPage.test.tsx`. Isolation fixture already present.

## Known unrelated failure

`apps/api/src/capabilities/evidence/review.db.test.ts` EVD-48 fails in `npm run check`: it compares a JS string sort of `createdAt|id` with the database's order, and rows created in the same millisecond tie. It is not touched by this change and fails on the ordering of uuids only.

## Docs to update

- `docs/product/feature-map.yml` / spec: CAP-10 to CAP-17 are now implemented (US-0302).
