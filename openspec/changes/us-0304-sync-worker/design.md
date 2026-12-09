# Design: continuous sync worker

## Build order

The build starts only after #69 (capture queue) is merged: `apps/api/src/capabilities/capture/`, `capture_items` and `insertHeldItem` come from #69 and do not exist on main yet. #86 (US-0301) and #88 (US-0302) also edit `capture/index.ts` and add capture migrations; they can land before or after this change in either order (different tables, requirement IDs are allocated: CAP-20 to CAP-29 here, CAP-10 to CAP-19 for #88, CAP-30 to CAP-34 for #86), and whichever builds later takes the next free migration number and merges the `index.ts` exports.

## Decisions a builder could get wrong

- **Advance the cursor only after the items are stored.** `syncGmail` fetches with no pooled connection held, then enqueues through `insertHeldItem` and only afterwards writes the new cursor. A crash after the enqueue but before the cursor write re-fetches the same messages on the next run, and the queue's `unique (workspace_id, source_id)` dedupes them (no loss, no duplicate). Never advance the cursor before the enqueue commits; that would lose messages.
- **Fail closed.** A provider error, a token read or exchange failure leaves the cursor unchanged and stores nothing; the account is skipped and the next tick retries. Calendar events are upserted before the sync token advances, so an event is never silently dropped.
- **No-cursor syncs are bounded; there is no backfill here (US-0202).** A first Gmail sync reads the profile's current history id, stores it and enqueues nothing: only mail that arrives after connecting is synced (CAP-22). A Calendar sync with no token lists events with timeMin = the run's start and stores the returned sync token (CAP-25).
- **Expired cursors catch up once, never loop.** Gmail 404 on `history.list`: read the profile's history id first (so mail arriving during the listing is caught by the next incremental run), then list messages with `q=after:<cursor updated_at minus 1 hour, epoch seconds>` (paged), enqueue them (duplicates are dropped by the queue), and store the profile id (CAP-24). Calendar 410 Gone: clear the token and run the timeMin listing once in the same run (CAP-25). The expired cursor is never requested again.
- **Ticks never overlap.** `main.ts` keeps an in-flight flag: if the previous sync tick is still running when the 60 s interval fires, that tick is skipped. Overlap would be safe (idempotent enqueue and upsert) but wastes provider quota and races cursor writes.
- **Gmail history id and calendar sync token are opaque cursors.** Store both as `text` and pass them back verbatim; never compare, parse or order them (history ids are bigint strings).
- **Calendar is a separate channel, not mail.** Calendar events are captured into `capture_calendar_events`; they never enter `capture_items`, whose sender and thread checks are mail-specific. Only mail goes through `insertHeldItem`.
- **The capture code never writes `mailbox_connections`.** The only write is inside the connections capability: `readRefreshToken` marks a connection `error` when its token cannot be decrypted (`connections/store.ts`), and the sync then skips that account (CAP-27). A token-exchange failure leaves the connection row untouched; reconnect is the recovery path for both.
- **Enumerating accounts without a privileged connection.** The worker has no session, and the `mailbox_connections` policies need both `app.workspace_id` and `app.user_id`, so a plain select sees nothing. The connections capability adds `listSyncTargets`, backed by a `security definer` SQL function that returns only identifiers (see Data model). RLS on `mailbox_connections` stays enabled and forced; no cross-tenant policy is added and the worker does not connect as a privileged role.
- **One workspace and user context per account.** `runSyncTick` syncs each target inside its own workspace transaction with `app.user_id` set to the target's user (the context `readRefreshToken` needs), one account at a time, catching each account's error so the tick never throws.
- **The worker imports the capture entry, it does not own the tables.** Only the capture capability writes `capture_sync_state`, `capture_calendar_events` and (via #69) `capture_items`; the worker's `main.ts` calls `runSyncTick` through `@mycrm/api/capture` (see Contracts for the `exports` entry; a deliberate exception to app boundaries, recorded below).
- **The worker needs the same secrets as the api for the token path.** `loadWorkerConfig` (new `apps/worker/src/config.ts`) requires `DATABASE_URL` and a `TOKEN_ENCRYPTION_KEY` of exactly 32 base64-decoded bytes and throws at startup otherwise, as the api does (`docs/platform-notes.md`, #17). Empty `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` starts the worker with the sync job off and one log line: no account can be connected without them, and the compose default leaves them empty, so failing startup would break a fresh stack (CAP-29). `docker-compose.yml` passes all three variables to the worker with the same defaults as the api.

## Data model

`packages/db/migrations/NNNN_capture_sync.sql` (`NNNN` = next free number on main; never hard-coded):

- `capture_sync_state` (`-- owner: capture`): `id uuid primary key default gen_random_uuid()`, `workspace_id` (references `workspaces`, on delete cascade), `account_email` (lowercase check), `channel` (`gmail` | `calendar`), `cursor` (text), `updated_at`; `unique (workspace_id, account_email, channel)`.
- `capture_calendar_events` (`-- owner: capture`): `id uuid primary key default gen_random_uuid()`, `workspace_id` (references `workspaces`, on delete cascade), `account_email`, `source_id` (Google event id), `summary` (nullable), `starts_at`, `ends_at`, `synced_at`; `unique (workspace_id, account_email, source_id)`.
- Both: tenant column `workspace_id`; `enable` and `force` RLS; select, insert and update policies for `mycrm_app` on `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; no delete policy (rows leave only with the workspace cascade). Grants to `mycrm_app`: select, insert, and column-limited update (`cursor`, `updated_at` on sync state; `summary`, `starts_at`, `ends_at`, `synced_at` on calendar events). ADR-0010 audit trigger `audit_row_change('id', 'workspace_id')`; the store acts as `system`. That trigger stores only the row id and the names of changed columns (`0007_audit_log.sql`), never values, so `summary` (personal data) never reaches `audit_events`.
- `public.list_sync_targets()` (`-- owner: connections`): `language sql stable security definer set search_path = ''`, returns `(workspace_id uuid, user_id uuid, account_email text)` from `public.mailbox_connections` joined to `public.workspace_members` on `(workspace_id, user_id)`, where `provider = 'google'` and `status = 'active'`, ordered by `workspace_id, user_id`. It never returns `refresh_token_ciphertext`, scopes or status. `revoke execute ... from public`; `grant execute ... to mycrm_app`. Same pattern as `session_lookup` (`0003_sessions.sql`). Caveat from `docs/platform-notes.md`: a security-definer function bypasses forced RLS only while its owner is a superuser or has bypassrls, until hosting gate #30 assigns a dedicated owner role.
- Retention: cursors are overwritten in place; calendar events accumulate and are consumed by records (F-06). No foreign key to `mailbox_connections` (keyed by `account_email`): after a disconnect the rows are inert and removed only with the workspace. Purging a disconnected account's calendar events and cursor (the events hold `summary`, personal data) belongs to the disconnect flow (onboarding) or F-06 retention, not here. Existing rows: none.
- Visibility: like `capture_items` in #69, both tables are workspace-wide, so every member of the workspace can read the events and cursors synced from any member's mailbox. This change follows #69's model; restricting reads per user is a product decision for the owner, not taken here.

## Contracts

- From #69 (capture queue), used as is: `pgCaptureStore(pool, ai).insertHeldItem(workspaceId, { sourceId, sender, subject, snippet })` where `subject` and `snippet` may be null; it sets the workspace context itself, inserts `on conflict (workspace_id, source_id) do nothing` and resolves without error on a repeat. If #69's built signature names these fields differently, the sync adapts to it; it needs no other queue function.
- New in the connections code module (spec capability `onboarding`, which owns `mailbox_connections` and ONB-08; its table policies are unchanged), exported through `connections/index.ts`: `listSyncTargets(pool)` returning `{ workspaceId, userId, accountEmail }[]` (calls `list_sync_targets()`). Existing `readRefreshToken(deps, who)` is used unchanged.
- The capture capability exports `runSyncTick` through its `index.ts`. `apps/api/package.json` gains `"exports": { "./capture": "./src/capabilities/capture/index.ts" }` (the same source-entry pattern as `@mycrm/shared`'s `exports`), and `apps/worker/package.json` gains the dependency `"@mycrm/api": "*"`. The worker's esbuild bundle and `tsc` resolve the TypeScript source through the workspace link; `npm run build` and `npm run typecheck` must pass for both apps. Only `./capture` is exported; the api's `main.ts` and other capabilities stay private.
- Deliberate exception: an app (worker) importing another app's capability. Rule 9 still holds (the import goes only through the capability's `index.ts`). Moving capture into `packages/` would move #69's code and its tests, a larger change than this story; a later change can do that without changing the contract.
- `apps/worker/src/config.ts`: `loadWorkerConfig(env)` returns `{ databaseUrl, encryptionKey: Buffer, google: { clientId, clientSecret } | null }`; `docker-compose.yml` worker service adds `TOKEN_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` with the api's defaults; `.env.example` already lists all three names and needs no change.
- No shared types in `packages/shared`; no device API; no HTTP route.

## Failure modes

- `listSyncTargets` fails (database down): the tick logs and returns; nothing is synced, nothing is written, the next tick retries.
- Gmail or Calendar API error, timeout or malformed body: cursor unchanged, nothing stored, the account is skipped, next tick retries (CAP-24, CAP-25).
- Gmail 404 on history (expired history id): read the profile id, list mail after the cursor's last update minus one hour, store the profile id; once per run (CAP-24). A failure during that catch-up keeps the old cursor and its `updated_at`, so the next run repeats the same bounded catch-up.
- Calendar 410 Gone (invalid sync token): clear and run one timeMin listing in the same run (CAP-25).
- Worker configuration missing or invalid: a bad or missing `TOKEN_ENCRYPTION_KEY` stops the worker at startup; missing Google credentials disable only the sync job (CAP-29).
- A tick still running when the next interval fires: the new tick is skipped.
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

- Follows ADR-0001 (tenant RLS), ADR-0005 (autonomy: the sync only reads and never sends, so no admission call), `CLAUDE.md` rule 6 (mail text is data; subject and snippet are stored, never interpreted), ADR-0007 (no model call in this change), ADR-0009 (the refresh token is read only through the encrypted store), ADR-0010 (audited writes as `system`; ids and column names only).
- No new ADR: cursors are provider cursors, not secrets; calendar events are ordinary tenant data; the definer function follows the existing `session_lookup` precedent and returns no secret.

## Access

- Read: `mycrm_app` in the workspace reads its own sync state and calendar events (select policies on `app.workspace_id`); `list_sync_targets()` reads connection identifiers across workspaces as definer and is executable only by `mycrm_app`.
- Write: only the capture store (actor `system`) inserts and updates the two new tables; no person-facing route writes them.
- Filter: every capture query runs under the workspace transaction helper, so RLS limits reads and writes to `app.workspace_id`; `readRefreshToken` additionally sets `app.user_id`.
- Volume: the tick processes one account at a time and pages provider results with the provider's page token; cursor lookups are by the unique key, never a full scan; `list_sync_targets()` returns one row per active connection (20 workspaces at MVP scale; it is a direct pg call, not a PostgREST read).
- Access columns: `workspace_id` is set from the workspace context, never caller input, and is not in the update grant.
