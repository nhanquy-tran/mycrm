Story: US-0304
Feature: F-03
Implements #72
Depends on: #69
Touches: capture, onboarding, packages/db/migrations, apps/worker/src/main.ts, apps/api/package.json, apps/worker/package.json, docker-compose.yml

# Continuous Gmail and Calendar sync worker (incremental, resumable)

## Why

US-0304: new mail and calendar events sync continuously, so records stay current without effort. The capture queue (#69) holds mail until its checks pass but is never filled; this change adds the sync that fills it from each connected Google mailbox, plus a calendar channel that captures events, both incremental and resumable. Google connect (#17) is already merged and provides the encrypted refresh token.

The build starts only after #69 is merged: `apps/api/src/capabilities/capture/`, `capture_items` and `insertHeldItem` come from it. The contract used is `insertHeldItem(workspaceId, { sourceId, sender, subject, snippet })`, idempotent on `(workspace_id, source_id)` (design, Contracts).

## What changes

- Migration `NNNN_capture_sync.sql`: `capture_sync_state` (one cursor per workspace, account and channel) and `capture_calendar_events` (one row per calendar event), owner capture, both forced RLS and ADR-0010 audited; and `list_sync_targets()`, owner connections, a `security definer` function returning only `(workspace_id, user_id, account_email)` of active Google connections.
- `listSyncTargets` in the connections capability wraps that function; RLS on `mailbox_connections` stays forced and no token leaves the connections capability except through `readRefreshToken`.
- `syncGmail` and `syncCalendar` in the capture capability: fetch only the changes since the stored cursor and persist the new cursor only after the items are stored. A first Gmail sync records the current history id and enqueues nothing; a first Calendar sync lists events from the run's start. An expired cursor (Gmail 404, Calendar 410) triggers one bounded catch-up in the same run.
- `loadWorkerConfig` makes the worker require a valid `TOKEN_ENCRYPTION_KEY` at startup and run the sync only when Google credentials are set; `docker-compose.yml` passes those variables to the worker.
- `refreshAccessToken` exchanges a stored refresh token for an access token at Google; `captureSyncStore` reads and writes cursors and upserts calendar events.
- `runSyncTick` syncs every listed account once per tick, each in its own workspace and user context, isolating each account's failure; the worker's `main.ts` calls it on its existing interval.
- Mail enqueues through the queue's `insertHeldItem` (idempotent, #69); calendar events upsert by source id.

## Out of scope

- The 90-day backfill and the live progress view (US-0202).
- Exclusion rules and the personal/internal classifier (US-0301, US-0302).
- Turning captured mail and calendar events into records with evidence (F-04, F-05, F-06).
- Microsoft 365 (on hold) and IMAP (US-0205).

## Impact

- New: `packages/db/migrations/NNNN_capture_sync.sql`, capture sync module `apps/api/src/capabilities/capture/sync.ts` and its store, `apps/worker/src/config.ts`.
- Changed for config: `docker-compose.yml` (worker gets `TOKEN_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`); `.env.example` already lists them.
- Changed: `apps/api/src/capabilities/connections/store.ts` and `index.ts` (export `listSyncTargets`), `apps/api/src/capabilities/capture/index.ts` (export the sync entry), `apps/worker/src/main.ts` (run the tick), `apps/worker/package.json` and `apps/api/package.json` (the worker imports the capture entry through a `./capture` subpath).
