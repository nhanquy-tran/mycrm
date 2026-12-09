# Design: continuous sync worker

## Decisions a builder could get wrong

- **Advance the cursor only after the items are stored.** `syncGmail` fetches with no pooled connection held, then enqueues through `insertHeldItem` and only afterwards writes the new cursor. A crash after the enqueue but before the cursor write re-fetches the same messages on the next run, and the queue's `unique (workspace_id, source_id)` dedupes them (no loss, no duplicate). Never advance the cursor before the enqueue commits — that would lose messages.
- **Fail closed.** A provider error, a token-exchange failure or an invalid sync token leaves the cursor unchanged and stores nothing; the account is skipped and the next tick retries. Calendar events are upserted before the sync token advances, so an event is never silently dropped.
- **Gmail history id and calendar sync token are opaque cursors.** Store both as `text` and pass them back verbatim; never compare, parse or order them (`historyId` values are bigint strings).
- **Calendar is a separate channel, not mail.** Calendar events are captured into `capture_calendar_events`; they never enter `capture_items`, whose sender and thread checks are mail-specific. Only mail goes through `insertHeldItem`.
- **The sync never writes `mailbox_connections`.** Token refresh lives in the capture capability; a token that cannot be refreshed skips the account (the connection row is untouched, and re-connect is the recovery path).
- **The worker imports the capture entry, it does not own the tables.** Only the capture capability writes `capture_sync_state`, `capture_calendar_events` and (via #69) `capture_items`; the worker's `main.ts` calls `runSyncTick` through `@mycrm/api/capture`.

## Data model

`packages/db/migrations/NNNN_capture_sync.sql` (`NNNN` = next free number on main; never hard-coded):

- `capture_sync_state` (`-- owner: capture`): `workspace_id`, `account_email`, `channel` (`gmail` | `calendar`), `cursor` (text), `updated_at`; `unique (workspace_id, account_email, channel)`.
- `capture_calendar_events` (`-- owner: capture`): `workspace_id`, `account_email`, `source_id` (Google event id), `summary`, `starts_at`, `ends_at`, `synced_at`; `unique (workspace_id, account_email, source_id)`.
- Both: tenant column `workspace_id`; `enable` and `force` RLS; select, insert and update policies on `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; no delete policy (rows leave only with the workspace cascade). Grants to `mycrm_app`: select, insert, and column-limited update (`cursor`, `updated_at` on sync state; `summary`, `starts_at`, `ends_at` on calendar events). ADR-0010 audit trigger; the store acts as `system`.
- Retention: cursors are overwritten in place; calendar events accumulate and are consumed by records (F-06). No foreign key to `mailbox_connections` (keyed by `account_email`): after a disconnect the rows are inert and removed only with the workspace.

## Contracts

- The capture capability exports `runSyncTick` and the sync service through its `index.ts`; `apps/api` exposes a `./capture` subpath so the worker imports it through `@mycrm/api/capture`. The worker adds `@mycrm/api` to its dependencies. No shared types in `packages/shared`; no device API.
- The sync reads the refresh token through the connections capability's `readRefreshToken` (its index), then exchanges it at Google; it never reads `mailbox_connections` directly.

## Failure modes

- Gmail or Calendar API error, timeout or malformed body: cursor unchanged, nothing stored, the account is skipped, next tick retries.
- Token exchange fails (invalid grant, revoked): account skipped, cursor unchanged.
- Invalid or expired calendar sync token (410 Gone): clear the calendar cursor and do a full sync on the next run.
- Database down while enqueuing or writing the cursor: the failing write rolls back, the cursor is unchanged, and the next run re-fetches; uniqueness prevents duplicates.
- Two connections in one workspace that share an `account_email`: they share one cursor and the mail queue dedupes by message id.

## Alternatives

- One combined "sync everything" function for mail and calendar: rejected, the two providers' incremental APIs differ and a failure in one must not stop the other.
- Have the worker write `capture_items` directly: rejected, violates one owner per table.
- Advance the cursor as soon as the fetch succeeds, before storing: rejected, loses mail and events on a crash.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0005 (mail text is data; the sync only reads and never sends), ADR-0007 (no model call in this change), ADR-0009 (the refresh token is read through the encrypted store), ADR-0010 (audited writes as `system`).
- No new ADR: cursors are provider cursors, not secrets; calendar events are ordinary tenant data.

## Access

- Read: `mycrm_app` in the workspace reads its own sync state and calendar events; the store reads inside the workspace transaction.
- Write: only the capture store (actor `system`) inserts and updates; no person-facing route writes these tables.
- Filter: every query runs under the workspace transaction helper, so RLS limits reads and writes to `app.workspace_id`.
- Volume: the sync processes one account at a time and pages provider results with the provider's page token; cursor lookups are by the unique key, never a full scan.
- Access columns: `workspace_id` is set from the workspace context, never caller input, and is not in the update grant.
