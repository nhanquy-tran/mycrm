# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [x] 1.1 `apps/api/src/capabilities/audit/audit.db.test.ts` (real Postgres, as `mycrm_app` and the owner; same skip rule and seeding as #2's `rls.test.ts`; never deletes from `audit_events`; every sign-in call sets `app.mode` to `multi` first, as #9 requires): `WSP-80 an update records the actor and changed columns`, `WSP-80 inserts and deletes are recorded`, `WSP-80 a first sign-in is recorded as system and still succeeds`, `WSP-81 the app role cannot update or delete events`, `WSP-81 the owner cannot rewrite history either`, `WSP-82 a missing or invalid actor fails closed` (two tests with that title prefix: missing actor; invalid actor), `WSP-83 an invitation insert stores no email or hash`, `WSP-84 another workspace and no workspace see nothing`.
- [x] 1.2 `apps/api/src/capabilities/audit/coverage.db.test.ts`: `WSP-85 a tenant table without the trigger fails the coverage test`.
- [x] 1.3 `apps/api/src/capabilities/audit/routes.test.ts` (injected store): `WSP-86 a member cannot read the log`, `WSP-86 invalid parameters and store failures fail closed`; `apps/api/src/capabilities/audit/routes.db.test.ts` (real Postgres): `WSP-86 filters and pages`.
- [x] 1.4 Add an `audit_events` fixture to the map in `packages/db/src/isolation.db.test.ts` (#8).

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_audit_log.sql` (next free number on main at build time): `-- owner: audit` table (no foreign key on `workspace_id`), index, forced RLS, select and insert policies, grants and revokes, append-only triggers, `audit_row_change` and its triggers on `workspaces`, `workspace_members`, `invitations`. Check it with `node .factory/core/packs/node-postgres/rls-check.mjs packages/db/migrations`.

## 3. API

- [x] 3.1 `apps/api/src/capabilities/audit/`: `GET /audit` with `requireRole('admin')`, cursor encoding, `index.ts`.
- [x] 3.2 `apps/api/src/capabilities/workspaces/context.ts` (#2): optional actor argument, checked before connecting, set with `set_config(..., true)`. #6's `POST /invitations` and `DELETE /invitations/:id` pass the session user as `person`; #6's `invitations.db.test.ts` write calls gain an actor argument, assertions unchanged (design, Changes to earlier code). (Route part done; the test-file part is a test concern, see NOTES.md.)
- [x] 3.3 `Actor`, `ActorKind` and `AuditEventView` in `packages/shared/src/index.ts`; mount the route in `apps/api/src/app.ts`.

## 4. Finish

- [ ] 4.1 Run `npm run check` and `npm run build`; fix every failure. (Blocked by the test concerns in NOTES.md.)
