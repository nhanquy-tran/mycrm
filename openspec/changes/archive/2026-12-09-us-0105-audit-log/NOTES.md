# Notes: us-0105-audit-log

## Summary

- `packages/db/migrations/0007_audit_log.sql`: `audit_events` (owner: audit, forced RLS, select/insert only, no-update/delete and no-truncate triggers for every role) and `audit_row_change()` attached to `workspaces`, `workspace_members`, `invitations`. A write by `mycrm_app` without an actor raises "audit actor not set"; owner/security-definer writes are `system`.
- `apps/api/src/capabilities/workspaces/context.ts`: optional `actor` argument, validated before connecting and set with `set_config(..., true)`. `POST /invitations` and `DELETE /invitations/:id` pass the session user as `person`.
- `apps/api/src/capabilities/audit/index.ts`: `GET /audit` (admins, filters, keyset pages of 50/100, tampered cursors rejected with 400, store failure 503), `pgAuditStore`, `checkAuditCoverage` (runs through `withAppRole` because the WSP-03 scan forbids direct pool queries). Mounted in `app.ts`.
- Verified: WSP-80 to WSP-85 and the WSP-86 unit tests pass against the real database (`audit.db.test.ts`, `coverage.db.test.ts`, `routes.test.ts`). Remaining failures are test-file defects, below.

## Test concerns

1. `packages/db/src/isolation.db.test.ts` (`audit_events` fixture) and `apps/api/src/capabilities/audit/routes.db.test.ts` (setup insert) both use `$1` as the `workspace_id` (uuid) and also as `$1::text` in the same statement. Postgres rejects this with `42P08 inconsistent types deduced for parameter $1 (text versus uuid)`. This fails WSP-60, WSP-61 and `WSP-86 filters and pages` regardless of the implementation. Fix in the tests: use `$1::uuid` / `$1::uuid::text` or a separate parameter for the row id. I cannot change a test file; the schema (`workspace_id uuid`) is fixed by the design.
2. `apps/api/src/capabilities/workspaces/invitations.db.test.ts`, `WSP-44 two concurrent invitations leave one pending`: the `insert` helper calls `withWorkspace(pool, t.ws, fn)` without an actor, so with auditing in place both inserts fail with "audit actor not set" and zero succeed. The design ("Changes to earlier code") says these write calls gain an actor argument (`{ kind: "person", id: <uuid> }`) with no assertion changes; the test was not updated (WSP-40 and WSP-45 appear to have been, WSP-44 was missed).

## Docs to update

- None beyond ADR-0010 and `openspec/specs/workspaces/spec.md`, which the archive step merges.

## Debugging

Three failures, all verdict **test** (the code is right; the developer's Test concerns were correct).

1. WSP-60 / WSP-61 (`packages/db/src/isolation.db.test.ts`, `audit_events` fixture) and `WSP-86 filters and pages` setup (`apps/api/src/capabilities/audit/routes.db.test.ts`)
   - Root cause: `$1` is used as the uuid `workspace_id` and as `$1::text` in one statement, so Postgres cannot deduce one type (`42P08 text versus uuid`). Fixture data defect, independent of the implementation.
   - Change: `$1::text` became `$1::uuid::text` in both inserts. No assertion touched.
2. WSP-44 "two concurrent invitations leave one pending" (`apps/api/src/capabilities/workspaces/invitations.db.test.ts`)
   - Root cause: the `insert` helper called `withWorkspace` without an actor, so the audit trigger rejected both writes ("audit actor not set"). The design ("Changes to earlier code") says write calls gain an actor.
   - Change: pass `{ kind: "person", id: randomUUID() }` as the fourth argument. Assertions unchanged.

Result: `npm run check` passes (39 files, 158 tests).
