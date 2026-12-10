## Decisions

- **Read calls only.** `fetchHubspotPage` issues `POST /crm/v3/objects/{type}/search` (a read) and `GET /crm/v3/objects/{type}?archived=true`; nothing else. Properties asked: contacts `firstname, lastname, email, phone, jobtitle`; companies `name, domain`; deals `dealname, amount`. Timeout 10 s; the token is sent only as the bearer header and never logged.
- **Cursor.** `hubspot_sync_state` holds per `(workspace_id, object_type)` `cursor_modified timestamptz` and `cursor_id text`. The search sorts by the object's modified property (contacts `lastmodifieddate`, companies and deals `hs_lastmodifieddate`; the builder confirms both names against the HubSpot API) then `hs_object_id`, ascending, and filters `(modified > c) OR (modified = c AND id > cid)`, so a page full of equal timestamps still advances. The first page of each tick starts 5 minutes before the cursor because the search index lags; re-reading is idempotent through the unique link key and writes only differing fields. The stored cursor never moves backward. The cursor moves in the same transaction as the page's writes, to the last item of the page; a failed page rolls back both. First run: no cursor, from the beginning.
- **One writer per workspace and type.** Each page transaction starts with `insert into hubspot_sync_state ... on conflict do nothing`, then `select ... from hubspot_sync_state where workspace_id = $1 and object_type = $2 for update`. A concurrent tick waits for the lock, so two ticks never create two records for one HubSpot id, and the loser re-reads the cursor the winner committed.
- **Upsert as source `hubspot`.** `hubspot_links (workspace_id, object_type, hubspot_id, record_id, archived_at)` with `unique (workspace_id, object_type, hubspot_id)`; insert is `on conflict do nothing` for replays; concurrency is serialised by the state-row lock above, so no record is created without its link. A new HubSpot id with an exact match (contact `lower(email)`, company `lower(name)`) links that record instead of creating one; otherwise a record is created. Deals always create. A link whose record was deleted in mycrm (by a person or the owner) is replaced by a new record on the next change of that HubSpot id: this is intended, HubSpot stays the source for a record mycrm no longer has.
- **People win.** `upsertSyncedRecords` locks the record (`for update`), reads `personEditedFields` after the lock in the same transaction, and writes only fields not edited by a person and whose value differs. It writes no `person_edits` row and no AI evidence (as the import apply, ADR-0015). Empty HubSpot properties never blank a mycrm value. A contact created from an email alone uses the email as first name.
- **Per-record failures never loop, never lose.** Only a deterministic validation failure (a contact with no first name, last name and email; a company or deal without a name) skips the record: it is counted in `hubspot_sync_state.skipped` and the cursor passes it, with a code and no property text stored. Any database error (deadlock, lock timeout, dropped connection, constraint) fails the page: the transaction rolls back, the cursor stays, `last_error` is set, and the next tick retries the page, so no valid record is lost.
- **Deleted in HubSpot.** Each tick also reads `archived=true` pages (limit 100, at most 5) resuming from `archived_after` in the state row; when a page has no further `after`, `archived_after` is cleared so the next tick rescans from the start (idempotent: only links `where archived_at is null` change). It sets `archived_at = now()` on links `where archived_at is null`. The record stays. A later change to the same HubSpot id (restored) clears `archived_at`.
- **Failures.** HubSpot 429: wait `Retry-After` (cap 10 s, 3 tries per page; the sleep is injectable), then stop the object type for this tick, cursor kept, connection unchanged. 5xx, timeout, network or unreadable body: stop that workspace's tick, cursor kept, `last_error = 'hubspot_unavailable'`. 401 or 403: `setHubspotConnectionStatus(..., 'error')` and stop; the tick lists only workspaces with an `active` connection, so it stays paused until the admin reconnects (#298 sets `active`); "needing attention" is the `error` status that GET in #298 returns. A token that cannot be decrypted is already marked `error` by `readHubspotToken`. Admission (ADR-0005, actor system) is asked per page: `record_create` when the page creates any record, `internal_write` when it updates linked records. A `suggest` or `off` level for either holds the whole page: nothing written, cursor kept, `last_error = 'not_admitted'`; the next tick asks again, so raising the level resumes sync. One workspace failing never stops the others.
- **Privacy.** HubSpot property values are data: written to records only, never logged, put in errors, the audit log or the AI router (no model call, egress log untouched). Writes get the row-level audit trigger rows of ADR-0010 with actor system.
- **Disconnect.** Deleting the connection (#298) removes it from `listHubspotConnections`, so sync stops; synced records, links and state are kept. A reconnect continues from the cursor.
- **Listing workspaces.** `mycrm_app` under forced RLS cannot read `hubspot_connections` across workspaces, so this change's migration adds `list_hubspot_sync_workspaces()` (owner `connections`), shaped like `list_held_workspaces()`: security definer, `set search_path = ''`, revoked from public, granted to `mycrm_app`. It raises `42501` unless its owner has `rolsuper` or `rolbypassrls`, and returns only workspace ids of `active` connections, never ciphertext. `runHubspotSyncTick` calls it, then reads each connection under that workspace. It works only while the function owner bypasses RLS (hosting gate #30; noted in NOTES.md).

## Wiring
Forms: None. The status page is #300; "needing attention" is the `error` status read by GET in #298.
Navigation: None.

## Data model

- `hubspot_sync_state` (owner `import`): `id uuid pk`, `workspace_id uuid not null` (references workspaces, on delete cascade), `object_type text check in ('contacts','companies','deals')`, `cursor_modified timestamptz`, `cursor_id text`, `archived_after text`, `skipped integer not null default 0`, `last_error text`, `last_synced_at`, `updated_at`; `unique (workspace_id, object_type)`.
- `hubspot_links` (owner `import`): `id`, `workspace_id` (same reference), `object_type`, `hubspot_id text not null check (length(hubspot_id) between 1 and 64)`, `record_id uuid not null` (no foreign key: the owner may delete records), `archived_at`, `created_at`, `updated_at`; `unique (workspace_id, object_type, hubspot_id)`.
- Both: ENABLE and FORCE RLS; select, insert and update policies for `mycrm_app` (the role the app connects as) on `workspace_id = app.workspace_id`; update grants limited to the cursor, state, `record_id`, `archived_at` and `updated_at` columns (never `workspace_id` or `hubspot_id`); audit trigger (ADR-0010); isolation-harness fixtures. Retention: until workspace deletion (cascade); they hold HubSpot ids and counts, no names. No existing rows. The migration takes the next free number when built.

## Access

Read: the worker reads as the workspace under RLS; no API route here.
Write: the worker only (actor system).
Filter: `where workspace_id = $1` plus RLS (`set_config('app.workspace_id', ...)` per workspace).
Volume: one page of 100 per fetch, at most 5 pages per type per tick, so no unbounded read.
Access columns: `workspace_id` and `hubspot_id` are not updatable.

## Contracts

Types stay local to `import`; `records` exports `upsertSyncedRecords`, `connections` exports `listHubspotConnections` (through the list function) and `setHubspotConnectionStatus`, each through its `index.ts`. No shared type, device API or extension impact.

## Failure modes

HubSpot error, any database error and admission refusal leave the cursor unchanged and the page rolled back or held. Only a validation-bad record is skipped with a code, so nothing loops and no valid record is lost. If the list function raises `42501`, the tick stops and logs a fixed code. If setting the connection `error` fails, that workspace's tick still stops.

## Alternatives

A pg advisory lock instead of the state-row lock: rejected, the row is needed anyway. Webhooks: need a public endpoint and app install; rejected for a private token. Full pull each tick: slow and hits HubSpot limits. A HubSpot id column on each record table: rejected, one links table keeps `records` unchanged.

## ADR impact

Follows ADR-0004 (people win), 0005 (record create and internal write are separate classes), 0009, 0010 and 0015 (imported values are not evidence). No new or changed ADR.
