Story: US-0103
Feature: F-01
Implements #29
Depends on: #2
Touches: workspaces, apps/api/src/capabilities/workspaces/context.ts, apps/api/src/capabilities/workspaces/context.test.ts, apps/api/src/capabilities/workspaces/rls.test.ts

# Harden the workspace context

## Why

The architect review of #2 (PR #22) found two medium defects in the per-request workspace context:

- **M2:** when `rollback` fails, `context.ts` releases the client to the pool while it may still be inside its transaction, still running as `mycrm_app` with `app.workspace_id` set. pg-pool hands that client to the next request, which can then act as the previous workspace.
- **M3:** the WSP-03 static scan only matches the literal `pool.query(` and `pool.connect(`. It misses typed calls (`pool.query<Row>(`), other pool names (`db.query(`, `ownerPool.connect(`), new pools made outside `main.ts`, and SQL that switches role or sets the workspace outside `context.ts`.

The review also listed lows that make the existing tests prove what the requirements say: writes denied on all three tenancy tables, the app role's attributes and privileges, a commit that silently rolled back, and the failure path of WSP-07.

## What Changes

- `context.ts`: after a callback error, a failed rollback releases the client with the error, so pg-pool destroys it; a successful rollback releases it normally. A `commit` whose result command is `ROLLBACK` (the transaction had already failed) throws instead of returning the callback's result.
- `context.test.ts`: WSP-09 checks both release paths and the silent-rollback commit; WSP-03's scan is widened (pattern, imports, role and workspace SQL, explicit allowlist, also `apps/worker/src`) and has a self-test on fixture strings.
- `rls.test.ts`: WSP-01 checks `mycrm_app` is not a superuser, cannot bypass RLS and has no write privilege; WSP-04 checks insert, update and delete on `workspaces`, `users` and `workspace_members`; WSP-07 adds the case where the callback fails.
- No migration and no new stored data.

## Capabilities

### Modified Capabilities
- `workspaces`: WSP-01, WSP-03, WSP-04, WSP-07 and WSP-09 get stronger scenarios. No requirement is weakened or removed.

## Out of scope

- The `ping(pool)` readiness check in `apps/api/src/main.ts` and `apps/worker/src/main.ts` (runs `select 1` as the owner through `@mycrm/db`, reads no tenant data).
- Scanning `packages/*/src` (the db package owns `createPool` and the migrator, which legitimately run as the owner).
- The catalog-wide isolation harness (#8, `us-0103-isolation-harness`).
- Changing the role model (a separate login role for the API); see design, Alternatives.

## Impact

- Changed: `apps/api/src/capabilities/workspaces/context.ts`, `context.test.ts`, `rls.test.ts`.
- Public API of the capability (`withWorkspace`, `withAppRole` from `index.ts`) is unchanged.
