# Tasks

Start only after #72 (sync worker, and the #69 queue) is merged. `listSyncTargets`, `readRefreshToken` and the token exchange are #72's names: adapt to the names and signatures #72 actually builds.

## 1. Tests first (titles start with the requirement ID; fake Gmail and token exchange, real Postgres)

- [ ] 1.1 `apps/api/src/capabilities/onboarding/backfill.db.test.ts`: ONB-20 to ONB-28, and the ONB-29 connect, re-consent, disconnect and reconnect scenario (through `createApp`).
- [ ] 1.2 `apps/api/src/capabilities/onboarding/progress.test.ts`: ONB-23 (`backfillProgress`, clock passed in).
- [ ] 1.3 `apps/api/src/capabilities/onboarding/routes.test.ts`: ONB-21, ONB-22 and ONB-23 status codes.
- [ ] 1.4 `apps/web/src/BackfillPage.test.tsx`: the ONB-29 page scenario (fake timers, fake onboarding client).

## 2. Database and shared

- [ ] 2.1 `packages/db/migrations/NNNN_onboarding_backfill.sql` (next free number on main) per design, including `connection_id` with `on delete cascade`; add the isolation-harness fixture.
- [ ] 2.2 `packages/shared/src/index.ts`: export `BackfillProgress`.

## 3. Connections (`apps/api/src/capabilities/connections/`)

- [ ] 3.1 `activeConnection` (store read, exported from `index.ts`); `ConnectionDeps.afterConnect` optional hook called by the callback after the upsert, errors logged and swallowed.

## 4. Onboarding capability (`apps/api/src/capabilities/onboarding/`)

- [ ] 4.1 `store.ts`: create on conflict do nothing, get by connection, guarded checkpoint.
- [ ] 4.2 `progress.ts`: `backfillProgress`.
- [ ] 4.3 `startBackfill` and `backfillRoutes`; mount in `apps/api/src/app.ts`.
- [ ] 4.4 `runBackfillTick` with the Gmail page loop, 45 s time box and per-account isolation; `index.ts` exports.

## 5. Web (`apps/web/src/`)

- [ ] 5.1 `api.ts`: onboarding client (`start`, `get`).
- [ ] 5.2 `BackfillPage.tsx` per the design's Wiring; `Root.tsx` serves it at `/settings/connections`; home page link "Mail import".

## 6. Wiring

- [ ] 6.1 `apps/api/package.json` `./onboarding` export; `apps/worker/src/main.ts` calls `runBackfillTick` beside the sync tick, with the same skip-if-running guard and only when Google is configured.
- [ ] 6.2 `apps/api/src/main.ts`: pass `afterConnect` calling `startBackfill` in the connections deps.
- [ ] 6.3 Run `npm run check` and `npm run build`.
