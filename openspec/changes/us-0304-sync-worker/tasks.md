# Tasks

## 1. Tests first (each test title starts with its requirement ID; fake providers, real Postgres)

- [ ] 1.1 `apps/api/src/capabilities/capture/sync.db.test.ts`: CAP-10 and CAP-11 (isolation as `mycrm_app` for both new tables: another workspace sees nothing, update changes 0 rows, insert with another workspace id fails `42501`, no workspace set sees nothing), CAP-12 (first sync enqueues mail and stores the history id), CAP-13 (incremental fetch from the cursor), CAP-14 (failed fetch keeps the cursor, next run resumes without duplicates), CAP-15 (calendar stores events then advances its sync token; a failed calendar fetch keeps the sync token), CAP-16 (two concurrent upserts of one event keep one row), CAP-17 (token-refresh failure skips one account and syncs the other), CAP-18 (a tick syncs every account and isolates one failure). Use a real pool as `mycrm_app`, stub Gmail and Calendar fetchers, and the capture store with a fake token exchange.
- [ ] 1.2 `apps/api/src/capabilities/capture/sync.test.ts`: `refreshAccessToken` exchanges a refresh token and fails closed on error; cursor read/write round-trips as text.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_capture_sync.sql` (`NNNN` = next free number on main): both tables with `-- owner: capture` before each `create table`, checks, unique constraints, enable and force RLS, select/insert/update policies on `app.workspace_id`, column-limited update grants to `mycrm_app`, and the ADR-0010 audit trigger (design, Data model).

## 3. Capture capability (`apps/api/src/capabilities/capture/`)

- [ ] 3.1 `sync.ts`: `syncGmail` and `syncCalendar` per design (fetch with no transaction held, store and write the cursor together, advance only after storing, fail closed); `refreshAccessToken` for the token exchange.
- [ ] 3.2 `sync-store.ts`: `captureSyncStore` with cursor read/write and calendar-event upsert, actor `system`; no delete paths.
- [ ] 3.3 `runSyncTick`: list connected accounts (through the connections index) and sync each one independently, so one account's failure does not stop the tick; export through `index.ts`.

## 4. Worker wiring

- [ ] 4.1 `apps/worker/src/main.ts`: call `runSyncTick` on the existing interval, isolated per account (the tick must not throw).
- [ ] 4.2 `apps/worker/package.json` and `apps/api/package.json`: worker depends on `@mycrm/api` and imports the capture entry through the `./capture` subpath.

## 5. Finish

- [ ] 5.1 Run `npm run check` and fix all failures.
