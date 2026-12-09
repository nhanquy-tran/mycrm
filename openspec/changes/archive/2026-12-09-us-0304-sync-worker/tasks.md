# Tasks

Start only after #69 (capture queue) is merged.

## 1. Tests first (each test title starts with its requirement ID; fake providers, real Postgres)

- [x] 1.1 `apps/api/src/capabilities/capture/sync.db.test.ts`: CAP-20 (isolation as `mycrm_app` for both new tables: another workspace sees nothing, update changes 0 rows, insert with another workspace id fails `42501`, no workspace set sees nothing), CAP-22 (first sync stores the profile history id and enqueues nothing), CAP-23 (incremental fetch from the cursor enqueues new mail), CAP-24 (failed fetch keeps the cursor, next run resumes without duplicates; a 404 on an expired history id does one bounded catch-up), CAP-25 (calendar stores events then advances its sync token, first listing carries `timeMin`; a failed calendar fetch keeps the sync token and a 410 Gone triggers one resync), CAP-21 (a cancelled event becomes a tombstone, an all-day event is normalised, the token advances), CAP-26 (two concurrent upserts of one event keep one row), CAP-27 (an undecryptable token marks the connection `error` and is skipped and not listed again; a failed token exchange is skipped; another account still syncs), CAP-28 (a tick lists and syncs accounts in two workspaces with RLS still forced and isolates one failure). Use a real pool as `mycrm_app`, stub Gmail and Calendar fetchers, and a fake token exchange.
- [x] 1.2 `apps/api/src/capabilities/capture/sync.test.ts`: `refreshAccessToken` exchanges a refresh token and fails closed on error; cursor read/write round-trips as text.
- [x] 1.3 `apps/worker/src/config.test.ts`: CAP-29 (missing or 16-byte key throws naming `TOKEN_ENCRYPTION_KEY`; empty Google credentials disable the sync; full config enables it).

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_capture_sync.sql` (`NNNN` = next free number on main): both tables with `-- owner: capture` before each `create table`, `id` primary keys, calendar `status`/`all_day` columns and the times-null-only-when-cancelled check, checks, unique constraints, enable and force RLS, select/insert/update policies on `app.workspace_id`, column-limited update grants to `mycrm_app`, the ADR-0010 audit trigger; and `list_sync_targets()` (`-- owner: connections`, security definer, `set search_path = ''`, identifiers only, `revoke execute ... from public`, `grant execute ... to mycrm_app`) (design, Data model).

## 3. Connections capability (`apps/api/src/capabilities/connections/`)

- [x] 3.1 `store.ts`: `listSyncTargets(pool)` calling `list_sync_targets()`; export through `index.ts`.

## 4. Capture capability (`apps/api/src/capabilities/capture/`)

- [x] 4.1 `sync.ts`: `syncGmail` and `syncCalendar` per design (fetch with no transaction held, store then write the cursor, advance only after storing, bounded no-cursor syncs, one catch-up on Gmail 404 and Calendar 410, fail closed; paged listings write the history id or sync token only after the last page is stored; mail source id `<account_email>:<message id>`; cancelled events as tombstones and all-day events normalised; no AI router, pass a rejecting stand-in if #69's store constructor requires one); `refreshAccessToken` for the token exchange.
- [x] 4.2 `sync-store.ts`: `captureSyncStore` with cursor read/write (including the cursor's `updated_at`) and calendar-event upsert, actor `system`; no delete paths.
- [x] 4.3 `runSyncTick`: list targets through `listSyncTargets` (connections index), read each token with `readRefreshToken` under that target's workspace and user, and sync each account independently so one failure does not stop the tick; export through `index.ts`.

## 5. Worker wiring and config

- [x] 5.1 `apps/worker/src/config.ts`: `loadWorkerConfig(env)` per design (CAP-29).
- [x] 5.2 `apps/worker/src/main.ts`: load the config at startup (throw on a bad key); when Google is configured, call `runSyncTick` on the existing interval with a skip-if-running guard (the tick must not throw); otherwise log once that sync is disabled.
- [x] 5.3 `apps/api/package.json`: `"exports": { "./capture": "./src/capabilities/capture/index.ts" }`; `apps/worker/package.json`: dependency `"@mycrm/api": "*"`; the worker imports `@mycrm/api/capture`.
- [x] 5.4 `docker-compose.yml`: worker service gets `TOKEN_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` with the same defaults as the api service.

## 6. Finish

- [ ] 6.1 Run `npm run check` and `npm run build` (both apps typecheck and bundle with the `./capture` subpath) and fix all failures.
