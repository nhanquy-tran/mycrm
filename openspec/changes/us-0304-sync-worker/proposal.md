Story: US-0304
Feature: F-03
Implements #72
Depends on: #69
Touches: capture, packages/db/migrations, apps/worker/src/main.ts, apps/api/package.json, apps/worker/package.json

# Continuous Gmail and Calendar sync worker (incremental, resumable)

## Why

US-0304: new mail and calendar events sync continuously, so records stay current without effort. The capture queue (#69) holds mail until its checks pass but is never filled; this change adds the sync that fills it from each connected Google mailbox, plus a calendar channel that captures events, both incremental and resumable. Google connect (#17) is already merged and provides the encrypted refresh token.

## What changes

- Migration `NNNN_capture_sync.sql` (owner: capture): `capture_sync_state` (one cursor per workspace, account and channel) and `capture_calendar_events` (one row per calendar event), both forced RLS and ADR-0010 audited.
- `syncGmail` and `syncCalendar` in the capture capability: fetch only the changes since the stored cursor, then persist the new cursor only after the items are stored.
- `refreshAccessToken` exchanges a stored refresh token for an access token at Google; `captureSyncStore` reads and writes cursors and upserts calendar events.
- `runSyncTick` syncs every connected account once per tick, isolating each account's failure; the worker's `main.ts` calls it on its existing interval.
- Mail enqueues through the queue's `insertHeldItem` (idempotent, #69); calendar events upsert by source id.

## Out of scope

- The 90-day backfill and the live progress view (US-0202).
- Exclusion rules and the personal/internal classifier (US-0301, US-0302).
- Turning captured mail and calendar events into records with evidence (F-04, F-05, F-06).
- Microsoft 365 (on hold) and IMAP (US-0205).

## Impact

- New: `packages/db/migrations/NNNN_capture_sync.sql`, capture sync module `apps/api/src/capabilities/capture/sync.ts` and its store.
- Changed: `apps/api/src/capabilities/capture/index.ts` (export the sync entry), `apps/worker/src/main.ts` (run the tick), `apps/worker/package.json` and `apps/api/package.json` (the worker imports the capture entry through a `./capture` subpath).
