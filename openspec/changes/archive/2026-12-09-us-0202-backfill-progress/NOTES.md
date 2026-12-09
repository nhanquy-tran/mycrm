# Notes: us-0202-backfill-progress

## Summary

- Migration `0028_onboarding_backfill.sql`: `onboarding_backfills` with forced RLS, column-level grants, audit trigger, cascade from `mailbox_connections`.
- `connections`: `activeConnection` and the optional `afterConnect` hook (errors logged as `backfill start failed`, connect still redirects).
- `onboarding`: `progress.ts` (`backfillProgress`), `backfill-store.ts` (start/reset, reads, guarded checkpoint), `backfill.ts` (`startBackfill`, `backfillRoutes`, `runBackfillTick` with 100-per-page listing, 10 concurrent gets, 45 s time box, per-account isolation).
- Held items are written through capture's `captureSyncStore().insertHeldItem` (same source id `<email>:<id>` as live sync, so overlap dedupes); no router or model is involved.
- Wiring: `./onboarding` export in `apps/api/package.json`, worker job `onboarding-backfill` (only when Google is configured), `afterConnect` in `apps/api/src/main.ts`, routes mounted in `app.ts`.
- Web: `createBackfillApi`, `BackfillPanel`, rendered in `ConnectionsPage` and passed from `Root.tsx`.

Verification: every ONB-20 to ONB-29 scenario runs in `backfill.db.test.ts`, `progress.test.ts` and `BackfillPanel.test.tsx` against real Postgres (migration applied); `npm run check` (525 tests) and `npm run build` pass.

## Deviations

- The Gmail `get` and `list` helpers are local to onboarding because capture does not export its `getJson`/message reader. The only capture additions used are the existing `captureSyncStore` and `refreshAccessToken` exports.
- No `routes.test.ts` was written by the test writer; the status codes are covered in `backfill.db.test.ts` (ONB-21 to ONB-23), so task 1.3 is ticked on that basis.
- `store.ts` is named `backfill-store.ts` to avoid confusion with other capabilities' stores.

## Docs to update

- `docs/architecture.md` / feature map: note the `onboarding_backfills` table and the `onboarding-backfill` worker job.
