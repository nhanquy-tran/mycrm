Story: US-0103
Feature: F-01
Implements #8
Depends on: #2, #3, #4
Touches: workspaces, packages/db/src/testing, packages/db/src/isolation.db.test.ts

# Isolation test harness: every table denies cross-workspace reads and writes

## Why

An admin must be sure a bug can never show another company's data (US-0103). Row-level security only protects tables that have it, force it, and are read by a role that does not own them. A harness that finds every tenant table on its own, and proves isolation as the app role, turns that into a test that fails when a new table forgets it.

## What changes

- A test helper in `packages/db/src/testing/` that reads the Postgres catalog and lists every base table in `public` with a `workspace_id` column. No hand-kept table list.
- Catalog checks per tenant table: RLS enabled and forced; a policy for every command `mycrm_app` is granted on it; `mycrm_app` is not the owner, not a superuser and has no `bypassrls`.
- Behaviour checks per tenant table, as the app role inside a transaction: with `app.workspace_id` set to workspace A, rows of workspace B cannot be selected, inserted, updated, moved or deleted; with no workspace set, nothing is visible and nothing errors.
- Each tenant table needs a row fixture (a function that inserts one row for a given workspace as the owner). A tenant table without a fixture fails the harness, naming the table. Fixtures for `workspace_members` (#2) and `sessions` (#4) ship here.
- Tables without `workspace_id` must be on an allowlist with a reason (today `workspaces`, `users`, `user_identities` and `schema_migrations`, with the reasons their own migrations give); any other fails.
- The suite runs in CI against the Postgres service. With `CI` set and no `DATABASE_URL`, it fails instead of skipping.

## Out of scope

- Fixtures for tables added by later changes (each such change adds its own; the harness forces it).
- Checking API routes (role checks are #7).
- Views and functions (none yet; a later change adds them to the harness if it creates any).

## Impact

- `packages/db/src/testing/` (catalog reader, checks, allowlist, self-tests)
- `packages/db/src/isolation.db.test.ts` (the fixture map and the run on `public`)
