# Design: continuous sync worker

## Build order

The build starts only after #69 (capture queue) is merged: `apps/api/src/capabilities/capture/`, `capture_items` and `insertHeldItem` come from #69 and do not exist on main yet. #86 (US-0301) and #88 (US-0302) also edit `capture/index.ts` and add capture migrations; they can land before or after this change in either order (different tables, requirement IDs are allocated: CAP-20 to CAP-29 here, CAP-10 to CAP-19 for #88, CAP-30 to CAP-34 for #86), and whichever builds later takes the next free migration number and merges the `index.ts` exports.

## Decisions a builder could get wrong

- **Advance the cursor only after the items are stored.** `syncGmail` fetches with no pooled connection held, then enqueues through `insertHeldItem` and only afterwards writes the new cursor. A crash after the enqueue but before the cursor write re-fetches the same messages on the next run, and the queue's `unique (workspace_id, source_id)` dedupes them (no loss, no duplicate). Never advance the cursor before the enqueue commits; that would lose messages.
- **Fail closed.** A provider error, a token read or exchange failure leaves the cursor unchanged and stores nothing; the account is skipped and the next tick retries. Calendar events are upserted before the sync token advances, so an event is never silently dropped.
- **Expired cursors fall back once, never loop.** Gmail 404 on `history.list` (history id too old) and Calendar 410 Gone both clear that channel's cursor and run the no-cursor sync once in the same run; the expired cursor is never requested again (CAP-24, CAP-25). The no-cursor sync is the same path as a first sync (no 90-day backfill; that is US-0202).
- **Gmail history id and calendar sync token are opaque cursors.** Store both as `text` and pass them back verbatim; never compare, parse or order them (history ids are bigint strings).
- **Calendar is a separate channel, not mail.** Calendar events are captured into `capture_calendar_events`; they never enter `capture_items`, whose sender and thread checks are mail-specific. Only mail goes through `insertHeldItem`.
- **The capture code never writes `mailbox_connections`.** The only write is inside the connections capability: `readRefreshToken` marks a connection `error` when its token cannot be decrypted (`connections/store.ts`), and the sync then skips that account (CAP-27). A token-exchange failure leaves the connection row untouched; reconnect is the recovery path for both.
- **Enumerating accounts without a privileged connection.** The worker has no session, and the `mailbox_connections` policies need both `app.workspace_id` and `app.user_id`, so a plain select sees nothing. The connections capability adds `listSyncTargets`, backed by a `security definer` SQL function that returns only identifiers (see Data model). RLS on `mailbox_connections` stays enabled and forced; no cross-tenant policy is added and the worker does not connect as a privileged role.
- **One workspace and user context per account.** `runSyncTick` syncs each target inside its own `withWorkspace` transaction with `app.user_id` set to the target's user (the context `readRefreshToken` needs), one account at a time, catching each account's error so the tick never throws.
- **The worker imports the capture entry, it does not own the tables.** Only the capture capability writes `capture_sync_state`, `capture_calendar_events` and (via #69) `capture_items`; the worker's `main.ts` calls `runSyncTick` through `@mycrm/api/capture`.

## Data model

`packages/db/migrations/NNNN_capture_sync.sql` (`NNNN` = next free number on main; never hard-coded):

- `capture_sync_state` (`-- owner: capture`): `id uuid primary key default gen_random_uuid()`, `workspace_id` (references `workspaces`, on delete cascade), `account_email` (lowercase check), `channel` (`gmail` | `calendar`), `cursor` (text), `updated_at`; `unique (workspace_id, account_email, channel)`.
- `capture_calendar_events` (`-- owner: capture`): `id uuid primary key default gen_random_uuid()`, `workspace_id` (references `workspaces`, on delete cascade), `account_email`, `source_id` (Google event id), `summary` (nullable), `starts_at`, `ends_at`, `synced_at`; `unique (workspace_id, account_email, source_id)`.
- Both: tenant column `workspace_id`; `enable` and `force` RLS; select, insert and update policies for `mycrm_app` on `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; no delete policy (rows leave only with the workspace cascade). Grants to `mycrm_app`: select, insert, and column-limited update (`cursor`, `updated_at` on sync state; `summary`, `starts_at`, `ends_at`, `synced_at` on calendar events). ADR-0010 audit trigger `audit_row_change('id', 'workspace_id')`; the store acts as `system`. That trigger stores only the row id and the names of changed columns (`0007_audit_log.sql`), never values, so `summary` (personal data) never reaches `audit_events`.
- `public.list_sync_targets()` (`-- owner: connections`): `language sql stable security definer set search_path = ''`, returns `(workspace_id uuid, user_id uuid, account_email text)` from `public.mailbox_connections` joined to `public.workspace_members` on `(workspace_id, user_id)`, where `provider = 'google'` and `status = 'active'`, ordered by `workspace_id, user_id`. It never returns `refresh_token_ciphertext`, scopes or status. `revoke execute ... from public`; `grant execute ... to mycrm_app`. Same pattern as `session_lookup` (`0003_sessions.sql`). Caveat from `docs/platform-notes.md`: a security-definer function bypasses forced RLS only while its owner is a superuser or has bypassrls, until hosting gate #30 assigns a dedicated owner role.
- Retention: cursors are overwritten in place; calendar events accumulate and are consumed by records (F-06). No foreign key to `mailbox_connections` (keyed by `account_email`): after a disconnect the rows are inert and removed only with the workspace. Existing rows: none.

## Contracts

- From #69 (capture queue), used as is: `pgCaptureStore(pool, ai).insertHeldItem(workspaceId, { sourceId, sender, subject, snippet })` where `subject` and `snippet` may be null; it sets the workspace context itself, inserts `on conflict (workspace_id, source_id) do nothing` and resolves without error on a repeat. If #69's built signature names these fields differently, the sync adapts to it; it needs no other queue function.
- New in the connections code module (spec capability `onboarding`, which owns `mailbox_connections` and ONB-08; its table policies are unchanged), exported through `connections/index.ts`: `listSyncTargets(pool)` returning `{ workspaceId, userId, accountEmail }[]` (calls `list_sync_targets()`). Existing `readRefreshToken(deps, who)` is used unchanged.
- The capture capability exports `runSyncTick` through its `index.ts`; `apps/api` exposes a `./capture` subpath so the worker imports it through `@mycrm/api/capture`. The worker adds `@mycrm/api` to its dependencies. No shared types in `packages/shared`; no device API; no HTTP route.

## Failure modes

- `listSyncTargets` fails (database down): the tick logs and returns; nothing is synced, nothing is written, the next tick retries.
- Gmail or Calendar API error, timeout or malformed body: cursor unchanged, nothing stored, the account is skipped, next tick retries (CAP-24, CAP-25).
- Gmail 404 on history (expired history id): clear and run the no-cursor sync once in the same run (CAP-24).
- Calendar 410 Gone (invalid sync token): clear and run one full sync in the same run (CAP-25).
- Token cannot be decrypted: `readRefreshToken` marks the connection `error` and throws; the account is skipped and is not listed again until reconnected (CAP-27).
- Token exchange fails (invalid grant, revoked): account skipped, cursor unchanged, connection row untouched (CAP-27).
- Database down while enqueuing or writing the cursor: the failing write rolls back, the cursor is unchanged, and the next run re-fetches; uniqueness prevents duplicates.
- Two connections in one workspace that share an `account_email`: they share one cursor and the mail queue dedupes by message id.

## Alternatives

- Connect the worker as a role with bypassrls, or add a cross-tenant select policy on `mailbox_connections`: rejected, both widen access to the token ciphertext; the definer function returns identifiers only.
- Iterate workspaces and members with the existing `list(who)`: rejected, it still needs a cross-tenant list of (workspace, user) pairs, which is the same problem.
- One combined "sync everything" function for mail and calendar: rejected, the two providers' incremental APIs differ and a failure in one must not stop the other.
- Have the worker write `capture_items` directly: rejected, violates one owner per table.
- Advance the cursor as soon as the fetch succeeds, before storing: rejected, loses mail and events on a crash.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0005 (mail text is data; the sync only reads and never sends), ADR-0007 (no model call in this change), ADR-0009 (the refresh token is read only through the encrypted store), ADR-0010 (audited writes as `system`; ids and column names only).
- No new ADR: cursors are provider cursors, not secrets; calendar events are ordinary tenant data; the definer function follows the existing `session_lookup` precedent and returns no secret.

## Access

- Read: `mycrm_app` in the workspace reads its own sync state and calendar events (select policies on `app.workspace_id`); `list_sync_targets()` reads connection identifiers across workspaces as definer and is executable only by `mycrm_app`.
- Write: only the capture store (actor `system`) inserts and updates the two new tables; no person-facing route writes them.
- Filter: every capture query runs under the workspace transaction helper, so RLS limits reads and writes to `app.workspace_id`; `readRefreshToken` additionally sets `app.user_id`.
- Volume: the tick processes one account at a time and pages provider results with the provider's page token; cursor lookups are by the unique key, never a full scan; `list_sync_targets()` returns one row per active connection (20 workspaces at MVP scale; it is a direct pg call, not a PostgREST read).
- Access columns: `workspace_id` is set from the workspace context, never caller input, and is not in the update grant.
