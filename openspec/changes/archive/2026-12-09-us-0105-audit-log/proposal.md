Story: US-0105
Feature: F-01
Implements #10
Depends on: #2, #3, #4, #6, #7, #8
Touches: workspaces, apps/api/src/capabilities/audit, packages/db/migrations, packages/db/src/isolation.db.test.ts, packages/shared/src/index.ts, apps/api/src/app.ts

# Append-only audit log for every write, by person or agent

## Why

An admin must see who or what changed anything, whether a person, an agent or the system (US-0105). The log is only useful if no write can skip it and nobody, including the app, can change it afterwards. The design is accepted as ADR-0010.

## What changes

- Migration `NNNN_audit_log.sql` (NNNN: the next free number on main at build time): table `audit_events` (owner: audit) with forced RLS, insert and select grants only, and triggers that reject any update, delete or truncate.
- A trigger function `audit_row_change` attached to every workspace table (`workspaces`, `workspace_members`, `invitations` today). Each insert, update or delete writes one event in the same transaction: actor kind (`person`, `agent` or `system`), actor id, operation, table, row id and the names of the changed columns, never their values.
- The actor comes from transaction-local settings `app.actor_kind` and `app.actor_id`. The workspace transaction helper of #2 takes the actor and sets them; the invitation routes of #6 pass the session user as `person`. A write by `mycrm_app` without an actor fails and rolls back. Writes inside the security-definer sign-in and invitation functions are recorded as `system`.
- A catalog test: every table with `workspace_id` (plus `workspaces`) has the audit trigger, except a reasoned list (`audit_events`, `sessions`).
- `GET /audit` (admins only): events newest first, filters by actor kind, actor, table and time range, keyset pages of 50 (at most 100).
- An `audit_events` fixture for the isolation harness (#8).

## Out of scope

- The audit page (#11).
- Auditing reads, sign-ins and sign-outs (sessions are authentication state).
- Retention limits, export and deletion.
- Agent identities (agents arrive later; the column accepts their id now).

## Impact

- `packages/db/migrations/NNNN_audit_log.sql` (next free number on main at build time)
- `apps/api/src/capabilities/audit/` (new capability: read route, cursor, coverage test)
- `apps/api/src/capabilities/workspaces/` (`context.ts` helpers take the actor; #6's invitation routes and their database test pass it; see design, Changes to earlier code)
- `packages/shared/src/index.ts` (`Actor`, `ActorKind`, `AuditEventView`)
- `packages/db/src/isolation.db.test.ts` (fixture)
- `apps/api/src/app.ts` (mount the audit route)
