## Decisions
- Order on PUT: role check, body check, HubSpot token check (unchanged), then one transaction: upsert the connection row (now including `connected_by = session user`, `connected_at = now()`), then `clearSyncPause(client, workspaceId)` on the same client. Commit only if both succeed. The body can never set `connected_by`.
- `clearOwnerMissing(client, workspaceId)` runs `update hubspot_sync_state set last_error = null where workspace_id = $1 and last_error = 'owner_missing'` (the trigger sets `updated_at`). A first connect has no state rows, so the clear is a no-op. It is idempotent; zero rows is success. Other `last_error` values are left alone.
- `connections` must not import `import` (import already imports connections): the function is injected like `purgeMailboxData`. `clearSyncPause` is a required dep, so the type checker enforces the wiring in `apps/api/src/app.ts`.
- Trigger `before update of last_error on hubspot_sync_state`: `new.updated_at := now()` when `new.last_error is distinct from old.last_error`. Writers that also set `updated_at` are unaffected.
- The migration never edits the #298 or #299 migrations: it adds `grant update (connected_by, connected_at)` on `hubspot_connections` (column grants add up). `workspace_id` stays non-updatable.

- Lock order: the PUT locks the connection row, then the state rows. The sync page transaction holds a state-row `for update` (#299), so the clear stays out of that transaction and the PUT runs `SET LOCAL lock_timeout = '5s'` inside its transaction (never a session-level set; a timeout fails closed as 503 `unavailable`, nothing changes).
- The trigger function is `security invoker`, with `-- owner: import` on the line before it (import owns `hubspot_sync_state`).

## Wiring
Forms: None. The connect form is #300; it calls the same PUT and sees the same answers.
Navigation: None.

## Data model
No new table. `hubspot_connections` (owner `connections`): update grant gains `connected_by` and `connected_at`; `hubspot_sync_state` (owner `import`) gains a trigger. RLS, audit trigger and fixtures unchanged. Retention unchanged. Existing rows unchanged.

## Access
Read: unchanged (members read the non-secret view under RLS).
Write: only an admin through PUT; the clear runs under the same workspace RLS context in the same transaction.
Filter: `where workspace_id = $1` plus RLS.
Volume: at most 3 sync-state rows per workspace.
Access columns: `connected_by` is now updatable by `mycrm_app`, but only the API sets it, always from the session; the body is never read for it. `workspace_id` stays non-updatable.

## HTTP answers
Unchanged from #298 (401, 403, 400, 503 `hubspot_unavailable`). A failed clear answers 503 `unavailable` and nothing changes (old token, `connected_by` and sync state kept).

## Contracts
`ConnectionDeps.hubspot` gains required `clearSyncPause`. No shared type, no web change.

## Failure modes
A database failure in the upsert or the clear rolls back both: fail closed, the pause stays, the admin retries. A failed HubSpot check changes nothing, as before.

## Alternatives
Clearing in the sync tick when it sees an active admin: rejected, the lead decided on reconnect. A direct update from `connections`: rejected, cross-capability table write.

## ADR impact
Follows ADR-0010 and rule 9 (one owner writes a table). No new ADR.
