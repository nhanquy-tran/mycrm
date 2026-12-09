# Design: disconnect purge

## Decisions a builder could get wrong

- **Build order.** Starts after #72 (its tables) and therefore #69 (`capture_items`). The existing migrations are not edited; this change adds delete policies in a new migration.
- **No import loop between capabilities.** Capture already imports connections (token read, targets), so connections must not import capture. The purge is injected: `ConnectionDeps` gains an optional `purgeMailboxData(client, workspaceId, accountEmail)` that `apps/api/src/main.ts` passes from the capture index. `ConnectionStore.remove` and `ConnectionStore.upsert` take the optional purge callback, run inside their transaction before commit with the transaction's client (shared purge step below); `remove` returns the deleted `account_email` (or null when no row).
- **One transaction, person actor.** Inside the connection store's workspace transaction (actor = the member): delete the connection `returning account_email`; if none, answer 404 and purge nothing (two concurrent disconnects by the same member are safe: the second waits on the row lock, deletes 0 rows, purges nothing). Then the shared purge step below. Any failure rolls back everything: the connection stays and the answer is 503.
- **Shared purge step, serialised per mailbox.** Disconnect and reconnect both run the same step inside their transaction, after their own row change: `select pg_advisory_xact_lock(hashtextextended($workspace_id::text || ':' || $email, 0))`, then `mailbox_email_in_use` (definer, because RLS hides other members' connections); if another member still has that email connected, skip the purge (they share one cursor, #72 design); otherwise delete from the three tables. The lock makes two members who disconnect the same mailbox at the same time run the check one after the other: the second waits until the first commits, and under READ COMMITTED its check is a new statement that sees the first member's connection gone, so exactly one of them purges. `account_email` is stored lower case (check in migration 0010), so the key needs no normalising. Lock order is always row lock, then advisory lock, so disconnect and reconnect cannot deadlock.
- **Reconnecting with a different account purges the old one.** `store.upsert` today updates `account_email` in place. It now reads the member's row `for update` first; after the upsert, if the stored email differs from the new one, it runs the shared purge step for the old email in the same transaction. The same email (a token refresh by reconnecting) purges nothing. If the purge fails, the upsert rolls back, the old connection stays, and the callback revokes the new token and redirects with `error=unavailable` as it does today for a store failure. The replaced old token is revoked after commit as today.
- **Revoke after commit.** The route decrypts the token first (as today), runs the transaction, then revokes at Google, best effort. A failed revoke or an undecryptable token never blocks the purge (ONB-07 kept).
- **Held mail is matched by source id prefix.** #72 stores mail source ids as `<account_email>:<message id>`; delete `where status = 'held' and starts_with(source_id, $email || ':')`. Never `like` (an email may contain `_` or `%`). Released items stay: they are consumed by records and fall under #96.
- **The held-only rule is in the database.** The `capture_items` delete policy has `status = 'held'`, so no code path can delete a released item.
- **Confirmation names what is deleted.** `GET /connections/google/impact` returns `{ accountEmail, calendarEvents, heldMail, syncCursors, shared }`; `shared: true` means another member keeps this mailbox, so nothing will be deleted and the counts are 0. `DELETE` without `confirm=true` answers 400 `confirmation_required` and changes nothing.
- **Known residual race.** A sync that already passed its token read when the member disconnects can write one more batch after the purge commits; no later tick reaches it (no connection), so it stays until workspace deletion. Accepted for MVP: the window is one account sync, and closing it needs the sync to take the same advisory lock and re-check the connection before it writes, which belongs to the sync worker (#72), not this change.
- **Mail is data (rule 6) and privacy.** The purge never reads `summary`, `subject` or `snippet`; audit rows carry ids and column names only (ADR-0010).

## Wiring

- Forms: None. This change is API only: no page in `apps/web` calls `/connections` yet (the `/settings/connections` page that the connect callback redirects to is not built). The confirmation dialog that reads `GET /connections/google/impact` and sends `DELETE /connections/google?confirm=true` is part of the connections settings page, a follow-up issue that depends on #101.
- Navigation: None.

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
- Purge hook missing: only the connection is deleted or replaced (fallback; main.ts always passes it).
- Reconnect purge fails: the upsert rolls back, the old connection and its data stay, the new token is revoked, redirect `error=unavailable`.
- Advisory lock wait: bounded by the other transaction, which holds it only for its own deletes; no lock is held across a network call.

## Alternatives

- Foreign key from the sync tables to `mailbox_connections` with cascade: rejected, the data is keyed by email not by connection, and the shared-mailbox case needs a check a cascade cannot make.
- A security-definer purge function: rejected, plain delete policies for `mycrm_app` keep the actor and RLS visible and testable.
- Purge on a later schedule: rejected, personal data would outlive the consent.
- `SERIALIZABLE` isolation for the disconnect instead of the advisory lock: rejected, it needs retry handling on serialisation failures in every caller, while the lock only orders disconnects of the same mailbox.
- Leaving reconnect with a different account out of scope: rejected, it reaches the same orphaned data through connect.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0009 (disconnect deletes the credential), ADR-0010 (audited deletes, ids only). No new ADR: no new data is stored.

## Access

- Read: `mycrm_app` reads counts of its own workspace's rows (select policies); `mailbox_email_in_use` reads connections across members as definer and returns a boolean.
- Write: delete policies scoped to `app.workspace_id`; `capture_items` only while held. Only the disconnect transaction calls them.
- Filter: every statement runs in the workspace transaction and filters by `workspace_id` and the account email.
- Volume: deletes are set-based SQL with no row loading; the counts are SQL `count(*)`.
- Access columns: `status` decides whether an item may be deleted; only the queue code (actor `system`) writes it and no person route can; `workspace_id` is not updatable.
