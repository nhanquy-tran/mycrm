# Tasks

Start only after #69 (capture queue) is merged.

## 1. Tests first (each test title starts with its requirement ID; fake providers, real Postgres)

- [ ] 1.1 `apps/api/src/capabilities/capture/sync.db.test.ts`: CAP-20 and CAP-21 (isolation as `mycrm_app` for both new tables: another workspace sees nothing, update changes 0 rows, insert with another workspace id fails `42501`, no workspace set sees nothing), CAP-22 (first sync enqueues mail and stores the history id), CAP-23 (incremental fetch from the cursor), CAP-24 (failed fetch keeps the cursor, next run resumes without duplicates; a 404 on an expired history id falls back to one full sync), CAP-25 (calendar stores events then advances its sync token; a failed calendar fetch keeps the sync token; a 410 Gone triggers one full resync), CAP-26 (two concurrent upserts of one event keep one row), CAP-27 (an undecryptable token marks the connection `error` and is skipped and not listed again; a failed token exchange is skipped; another account still syncs), CAP-28 (a tick lists and syncs accounts in two workspaces with RLS still forced and isolates one failure). Use a real pool as `mycrm_app`, stub Gmail and Calendar fetchers, and the capture store with a fake token exchange.
- [ ] 1.2 `apps/api/src/capabilities/capture/sync.test.ts`: `refreshAccessToken` exchanges a refresh token and fails closed on error; cursor read/write round-trips as text.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_capture_sync.sql` (`NNNN` = next free number on main): both tables with `-- owner: capture` before each `create table`, `id` primary keys, checks, unique constraints, enable and force RLS, select/insert/update policies on `app.workspace_id`, column-limited update grants to `mycrm_app`, the ADR-0010 audit trigger; and `list_sync_targets()` (`-- owner: connections`, security definer, `set search_path = ''`, identifiers only, `revoke execute ... from public`, `grant execute ... to mycrm_app`) (design, Data model).

## 3. Connections capability (`apps/api/src/capabilities/connections/`)

- [ ] 3.1 `store.ts`: `listSyncTargets(pool)` calling `list_sync_targets()`; export through `index.ts`.

## 4. Capture capability (`apps/api/src/capabilities/capture/`)

- [ ] 4.1 `sync.ts`: `syncGmail` and `syncCalendar` per design (fetch with no transaction held, store then write the cursor, advance only after storing, one full-sync fallback on Gmail 404 and Calendar 410, fail closed); `refreshAccessToken` for the token exchange.
- [ ] 4.2 `sync-store.ts`: `captureSyncStore` with cursor read/write and calendar-event upsert, actor `system`; no delete paths.
- [ ] 4.3 `runSyncTick`: list targets through `listSyncTargets` (connections index), read each token with `readRefreshToken` under that target's workspace and user, and sync each account independently so one failure does not stop the tick; export through `index.ts`.

## 5. Worker wiring

- [ ] 5.1 `apps/worker/src/main.ts`: call `runSyncTick` on the existing interval (the tick must not throw).
- [ ] 5.2 `apps/worker/package.json` and `apps/api/package.json`: worker depends on `@mycrm/api` and imports the capture entry through the `./capture` subpath.

## 6. Finish

- [ ] 6.1 Run `npm run check` and fix all failures.
