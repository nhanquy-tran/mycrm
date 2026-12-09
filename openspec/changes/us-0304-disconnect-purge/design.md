# Design: disconnect purge

## Decisions a builder could get wrong

- **Build order.** Starts after #72 (its tables) and therefore #69 (`capture_items`). The existing migrations are not edited; this change adds delete policies in a new migration.
- **No import loop between capabilities.** Capture already imports connections (token read, targets), so connections must not import capture. The purge is injected: `ConnectionDeps` gains an optional `purgeMailboxData(client, workspaceId, accountEmail)` that `apps/api/src/main.ts` passes from the capture index. `ConnectionStore.remove` takes an optional callback run inside its transaction, after the delete and before commit, with the transaction's client; `remove` returns the deleted `account_email` (or null when no row).
- **One transaction, person actor.** Inside the connection store's workspace transaction (actor = the member): delete the connection `returning account_email`; if none, answer 404 and purge nothing (two concurrent disconnects are safe: the second waits on the row lock, deletes 0 rows, purges nothing). Then `mailbox_email_in_use` (definer, because RLS hides other members' connections); if another member still has that email connected, skip the purge (they share one cursor, #72 design). Otherwise delete from the three tables. Any failure rolls back everything: the connection stays and the answer is 503.
- **Revoke after commit.** The route decrypts the token first (as today), runs the transaction, then revokes at Google, best effort. A failed revoke or an undecryptable token never blocks the purge (ONB-07 kept).
- **Held mail is matched by source id prefix.** #72 stores mail source ids as `<account_email>:<message id>`; delete `where status = 'held' and starts_with(source_id, $email || ':')`. Never `like` (an email may contain `_` or `%`). Released items stay: they are consumed by records and fall under #96.
- **The held-only rule is in the database.** The `capture_items` delete policy has `status = 'held'`, so no code path can delete a released item.
- **Confirmation names what is deleted.** `GET /connections/google/impact` returns `{ accountEmail, calendarEvents, heldMail, syncCursors, shared }`; `shared: true` means another member keeps this mailbox, so nothing will be deleted and the counts are 0. `DELETE` without `confirm=true` answers 400 `confirmation_required` and changes nothing.
- **Known residual race.** A sync that already passed its token read when the member disconnects can write one more batch after the purge commits; no later tick reaches it (no connection), so it stays until workspace deletion. Accepted for MVP: the window is one account sync, and closing it needs a connection lock across capabilities.
- **Mail is data (rule 6) and privacy.** The purge never reads `summary`, `subject` or `snippet`; audit rows carry ids and column names only (ADR-0010).

## Data model

`packages/db/migrations/NNNN_capture_purge.sql` (next free number on main; no new tables, so no owner comment):

- Policies `for delete to mycrm_app using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)` on `capture_sync_state` and `capture_calendar_events`; the same plus `and status = 'held'` on `capture_items`. `grant delete` on the three tables to `mycrm_app`. Existing select, insert and update policies and column grants are unchanged.
- Audit: the tables already carry the ADR-0010 trigger on insert, update and delete; no change.
- `public.mailbox_email_in_use(p_workspace uuid, p_email text) returns boolean` (`-- owner: connections`): `language sql stable security definer set search_path = ''`, `select exists (select 1 from public.mailbox_connections where workspace_id = p_workspace and account_email = p_email and provider = 'google')`; `revoke execute ... from public`, `grant execute ... to mycrm_app`. It returns a boolean, never a token. Same definer caveat as `list_sync_targets` (platform-notes, hosting gate #30).
- Retention: data is purged on disconnect as above; otherwise unchanged. Existing rows: none affected.

## Contracts

- `ConnectionDeps.purgeMailboxData` is optional; when absent (tests, an api without capture) disconnect behaves as before.
- `GET /connections/google/impact` and `DELETE /connections/google?confirm=true` answers: 401 no session, 404 `not_connected`, 400 `confirmation_required` (missing or any value other than `true`), 503 `unavailable` on a database failure, 200 `{ revoked, purged: { calendarEvents, heldMail, syncCursors } }` on delete. No shared types in `packages/shared`.
- Empty fields: held mail with null subject or snippet is deleted like any other; the purge never depends on them.

## Failure modes

- Database failure in the delete, the in-use check or any purge statement: the transaction rolls back, connection and data stay, 503, nothing revoked; the member can retry.
- Revoke fails or the token cannot be decrypted: the purge is still committed, `revoked: false`.
- Impact read fails: 503, nothing changed.
- Purge hook missing: only the connection is deleted (fallback; main.ts always passes it).

## Alternatives

- Foreign key from the sync tables to `mailbox_connections` with cascade: rejected, the data is keyed by email not by connection, and the shared-mailbox case needs a check a cascade cannot make.
- A security-definer purge function: rejected, plain delete policies for `mycrm_app` keep the actor and RLS visible and testable.
- Purge on a later schedule: rejected, personal data would outlive the consent.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0009 (disconnect deletes the credential), ADR-0010 (audited deletes, ids only). No new ADR: no new data is stored.

## Access

- Read: `mycrm_app` reads counts of its own workspace's rows (select policies); `mailbox_email_in_use` reads connections across members as definer and returns a boolean.
- Write: delete policies scoped to `app.workspace_id`; `capture_items` only while held. Only the disconnect transaction calls them.
- Filter: every statement runs in the workspace transaction and filters by `workspace_id` and the account email.
- Volume: deletes are set-based SQL with no row loading; the counts are SQL `count(*)`.
- Access columns: `status` decides whether an item may be deleted; only the queue code (actor `system`) writes it and no person route can; `workspace_id` is not updatable.
