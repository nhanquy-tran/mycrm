# Tasks

Start only after #72 (sync worker, and the #69 queue) is merged.

## 1. Tests first (titles start with the requirement ID; fake Gmail and token exchange, real Postgres)

- [ ] 1.1 `apps/api/src/capabilities/onboarding/backfill.db.test.ts`: ONB-20 to ONB-28.
- [ ] 1.2 `apps/api/src/capabilities/onboarding/progress.test.ts`: ONB-23 (`backfillProgress`).
- [ ] 1.3 `apps/api/src/capabilities/onboarding/routes.test.ts`: ONB-21, ONB-22 and ONB-23 status codes.

## 2. Database and shared

- [ ] 2.1 `packages/db/migrations/NNNN_onboarding_backfill.sql` (next free number on main) per design; add the isolation-harness fixture.
- [ ] 2.2 `packages/shared/src/index.ts`: export `BackfillProgress`.

## 3. Onboarding capability (`apps/api/src/capabilities/onboarding/`)

- [ ] 3.1 `store.ts`: `pgBackfillStore` (create on conflict do nothing, get, guarded checkpoint).
- [ ] 3.2 `progress.ts`: `backfillProgress`.
- [ ] 3.3 `startBackfill` and `backfillRoutes`; mount in `apps/api/src/app.ts`.
- [ ] 3.4 `runBackfillTick` with the Gmail page loop, 45 s time box and per-account isolation; `index.ts` exports.

## 4. Wiring

- [ ] 4.1 `apps/api/package.json` `./onboarding` export; `apps/worker/src/main.ts` calls `runBackfillTick` beside the sync tick, with the same skip-if-running guard and only when Google is configured.
- [ ] 4.2 Run `npm run check` and `npm run build`.
