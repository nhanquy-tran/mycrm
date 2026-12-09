# Design: append-only audit log

Builds on #2 (`workspaces`, `workspace_members`, `mycrm_app`, the workspace transaction helper), #3 and #6 (security-definer functions that write tenancy rows), #4 (session context), #7 (`requireRole`) and #8 (isolation harness). The design is accepted as ADR-0010 (append-only audit log). This change lands after #6 (its migration takes the next free number on main at build time, which is above #6's), so `invitations` exists when the triggers are attached.

## Decisions a builder could get wrong

- Capture is a database trigger, not an API call, so no write path can forget it. `audit_row_change()` is `security invoker`, `set search_path = ''`, `after insert or update or delete ... for each row`. Trigger arguments: the row id column and the workspace column (`'id', 'id'` for `workspaces`; `'user_id', 'workspace_id'` for `workspace_members`; `'id', 'workspace_id'` for `invitations`).
- Changed columns: on insert, keys of `to_jsonb(new)` with non-null values; on update, keys where `to_jsonb(new) -> k is distinct from to_jsonb(old) -> k`; on delete, none. Values are never copied. `token_hash` is just a column name like any other.
- Actor: `nullif(current_setting('app.actor_kind', true), '')` and `app.actor_id`. If unset and `current_user = 'mycrm_app'`, raise (SQLSTATE `P0001`, "audit actor not set"): the write fails closed. If unset inside a security-definer function (`current_user` is the owner), record `system` with no id. In this change the sign-in callback sets no actor, so sign-up and invitation acceptance are recorded as `system`; naming the accepting person is a later refinement.
- The workspace and app-role helpers of #2 gain an optional last argument, the actor `{ kind: "person" | "agent" | "system", id: string | null }`, and call `set_config('app.actor_kind', ..., true)` and `set_config('app.actor_id', ..., true)` next to `app.workspace_id`. Optional keeps #2's read-only tests and call sites valid; the database still refuses any audited write without an actor, so forgetting it fails closed. The `Actor` and `ActorKind` types live in `packages/shared` (not in the audit capability), so `workspaces` and `audit` do not import each other.
- The isolation harness of #8 writes nothing as `mycrm_app` that reaches the trigger (its denied statements fail on RLS or grants first, and row triggers do not fire on zero affected rows); its fixtures insert as the owner and are recorded as `system`, so it needs no change beyond the new fixture.
- `audit_events.workspace_id` has no foreign key. The log must outlive what it describes: with `on delete cascade`, deleting a workspace would cascade into `audit_events`, hit the no-delete trigger and fail; with a plain foreign key, the `delete` event that the trigger on `workspaces` writes would point at a row that no longer exists and fail. Existing test clean-ups that delete their seeded workspaces as the owner (#2, #3, #4, #6) keep working and leave their events behind. Tests never delete from `audit_events`.
- Append-only: `mycrm_app` gets only `select, insert` on `audit_events`. A `before update or delete` row trigger and a `before truncate` statement trigger raise for every role, including the owner, so even a mistaken migration cannot rewrite history (a future retention job needs an approved migration that drops the trigger).
- `sessions` writes are not audited (authentication state, written on every sign-in); `users` and `user_identities` have no workspace. Both reasons live in the coverage test's exception list.
- Read query: keyset on `(occurred_at, id)` descending; `limit` default 50, max 100; filters bind as parameters; the actor name comes from `left join public.users` (visible under #2's policy only for current members, otherwise null).

## Changes to earlier code

- #2 `apps/api/src/capabilities/workspaces/context.ts`: `withWorkspace(pool, workspaceId, fn, actor?)` and `withAppRole(pool, fn, actor?)`. A given actor is checked before a connection is taken (kind one of the three; id a uuid for `person` and `agent`, null for `system`; otherwise reject like an invalid workspace id) and set with `set_config(..., true)` right after `app.workspace_id`. Without an actor nothing is set. #2's tests stay unchanged.
- #6 invitation routes in `apps/api/src/capabilities/workspaces/`: `POST /invitations` and `DELETE /invitations/:id` pass `{ kind: "person", id: session.userId }`. `GET /invitations` is unchanged.
- #6 `invitations.db.test.ts`: the calls that insert or update invitations as `mycrm_app` (WSP-40, WSP-44, WSP-45 revoke) gain an actor argument; no assertion changes. Without it they would now fail with "audit actor not set".
- #3 and #4: no change. Their writes go to `sessions` (not audited) or happen inside `sign_in_with_identity` and `accept_invitation`, which run as the function owner and are recorded as `system`.
- #8: one fixture added to the map in `packages/db/src/isolation.db.test.ts`.

## Data model

`packages/db/migrations/NNNN_audit_log.sql` (NNNN: the next free number on main at build time; the pack's migration check requires it to be above main), `-- owner: audit` on the line before `create table`:

- `audit_events`: `id bigint generated always as identity primary key`, `workspace_id uuid not null` (no foreign key, see Decisions), `occurred_at timestamptz not null default now()`, `actor_kind text not null check (actor_kind in ('person','agent','system'))`, `actor_id uuid`, `operation text not null check (operation in ('insert','update','delete'))`, `table_name text not null`, `row_id text not null`, `changed_columns text[] not null default '{}'`, `check ((actor_kind = 'system') = (actor_id is null))`.
- Index `(workspace_id, occurred_at desc, id desc)`.
- Enable and force RLS. Policies for `mycrm_app` with `<ctx>` = `nullif(current_setting('app.workspace_id', true), '')::uuid`: select `workspace_id = <ctx>`; insert with check `workspace_id = <ctx>`. No update or delete policy.
- Grants: `select, insert` to `mycrm_app`; `revoke update, delete, truncate on audit_events from public, mycrm_app`. Triggers `audit_events_no_update_delete` and `audit_events_no_truncate` raise.
- Triggers `audit_row_change` on `workspaces`, `workspace_members`, `invitations`.
- Retention: kept indefinitely; events hold ids and column names only, no values. Deleting a workspace leaves its events (no workspace deletion feature exists yet; a retention or erasure job needs its own approved migration that lifts the no-delete trigger). Existing rows: none; rows written before this migration have no history.

## Access

- Read: admins of the workspace through `GET /audit`; RLS select policy limits rows to `app.workspace_id`.
- Write: only the trigger inserts, as the role that made the write; RLS `with check` ties the event to the current workspace. Nobody updates or deletes.
- Filter: `<ctx>` in the policy plus the optional `actor_kind`, `actor_id`, `table_name` and time-range parameters.
- Volume: can exceed 1000 rows; the API never returns more than 100 per page and pages by keyset in SQL.
- Access columns: `workspace_id` and `actor_*` are set by the trigger from the row and the transaction settings; `mycrm_app` cannot update any column.

## Contracts

- `GET /audit` (browser `/api/audit`), `requireRole('admin')`. Query: `actorKind`, `actorId` (uuid), `table`, `from`, `to` (ISO 8601), `before` (opaque cursor), `limit` (1 to 100). 200 `{ events: AuditEventView[], nextCursor: string | null }`; 400 on an invalid parameter; 403 non-admin; 503 store failure.
- `AuditEventView`: `id`, `occurredAt`, `actorKind`, `actorId`, `actorName`, `operation`, `table`, `rowId`, `changedColumns`. Shared types `AuditEventView` and `ActorKind` in `packages/shared`.
- Shared `Actor` type (`{ kind: ActorKind; id: string | null }`) in `packages/shared`; the workspace helper and the audit capability both import it from there. The audit capability `index.ts` exports the route.

## Failure modes

- Event insert fails (constraint, RLS, database error): the trigger raises, so the original write rolls back.
- Write by `mycrm_app` without an actor: raises, write rolls back.
- Update, delete or truncate of `audit_events` by anyone: raises.
- Database error on `GET /audit`: 503, no partial page.
- Invalid cursor or filter: 400, no query runs.

## Alternatives

- Calling an audit function from each API handler: simpler SQL, but a forgotten call silently drops history, which US-0105 forbids.
- Storing old and new values: richer, but copies personal data into a second place; record values and their history belong to the evidence ledger (ADR-0004).
- A generic trigger that finds the row id from the primary key catalog at run time: no arguments, but slower and harder to read; explicit trigger arguments are simpler.

## ADR impact

- Follows ADR-0005 (every action by a person, AI or agent is logged), ADR-0004 (values and their history stay in the evidence ledger), ADR-0001 and ADR-0008.
- Implements ADR-0010 (append-only audit log): one `audit_events` table owned by `audit`, select and insert only for the app role, triggers refusing update, delete and truncate for every role, column names and never values, a write without an actor fails, and a CI check for a missing trigger.
