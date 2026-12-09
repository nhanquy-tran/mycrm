## Summary

- `packages/db/migrations/0002_workspaces.sql`: role `mycrm_app`, tables `workspaces`, `users`, `workspace_members`, enabled and forced RLS, select-only policies keyed on `app.workspace_id`, select grants.
- `apps/api/src/capabilities/workspaces/context.ts`: `withWorkspace` (uuid check, then begin, `set local role mycrm_app`, transaction-local `set_config`, commit; rollback on error; release in `finally`) and `withAppRole` (same, no workspace).

## Verification

- WSP-03 (no pool use outside context), WSP-08, WSP-09: `context.test.ts` passes locally.
- WSP-01 to WSP-07: `rls.test.ts` needs a real Postgres. `DATABASE_URL` is not set in this environment and no server is available, so these were NOT run here; CI migrates and runs them.
- `npm run build` passes. `npm run check` passes typecheck and lint; its only failure is `rls.test.ts` throwing "DATABASE_URL is required in CI" (environment, not code).
- Tasks 2.2 (`db:migrate` and `rls-check.mjs`) and 4.1 left unticked: the rls-check command needed approval and was not run, and `check` is not fully green without a database.

## Docs to update

None.

## Debugging

### rls.test.ts suite fails: "DATABASE_URL is required in CI" (WSP-01 to WSP-07, 9 tests)
- Root cause: the gate environment has `CI` set but no `DATABASE_URL` and no reachable Postgres. `rls.test.ts:8` enables the suite when `CI` is set, and `beforeAll` (line 28) throws when the URL is missing. `.github/workflows/ci.yml` supplies a Postgres service and `DATABASE_URL`, so the real CI run has both.
- Evidence: `.factory/tmp/green.log`, `check.log` and `gate-tail.txt` show the same single failed suite. The other 7 files pass (16 tests), and typecheck and lint are clean. The failure is thrown before any query runs, so it says nothing about the migration or the RLS policies.
- Verdict: neither code nor test. The environment lacks a database, and the spec is clear. Nothing was changed.
- Not verified: WSP-01 to WSP-07 have never run against a real Postgres. Starting a server was outside the debugger's allowed commands. The first run with a database, in CI or locally with `DATABASE_URL` and `npm run db:migrate`, is the real test of `0002_workspaces.sql` and `context.ts`.
- Tasks 2.2 and 4.1 stay unticked until that run passes.
