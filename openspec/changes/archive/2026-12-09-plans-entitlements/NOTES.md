# Notes

PR body: `Story: US-1501`, `Spec: plans-entitlements`. The feature map row for F-15 is updated by the completion review.

## Summary
- Migration `0045_workspace_plan.sql`: `workspaces.plan` (default `free`, check constraint, column comment).
- `workspaces/plan.ts` `setPlan` (changed / unchanged / missing), exported from the workspaces index.
- `plans/`: `entitlements`, `parsePlan`, `getWorkspacePlan` (through `withWorkspace`), `cli.ts` (`runPlanSet`, own pool from `DATABASE_URL`, ended in `finally`, generic failure message), `plan:set` script.
- Verified: PLN-01..12 pass (`entitlements.test.ts`, `plan.db.test.ts`, `set-plan.db.test.ts`, `cli.test.ts`, `cli.db.test.ts`) against a real database. `npm run build` passes.

## Test concerns
- `apps/api/src/capabilities/workspaces/context.test.ts` WSP-03 ("no API module queries the pool outside the context helpers") now fails with two hits that the approved design requires:
  - `api/src/capabilities/workspaces/plan.ts`, rule `pool-call`: design says `setPlan(pool, ...)` runs `update workspaces ...` on the owner-role pool it is given (it cannot use `withWorkspace`, which sets role `mycrm_app`, which has no update grant).
  - `api/src/capabilities/plans/cli.ts`, rule `create-pool-import`: design says the command creates its own owner-role pool with `createPool` from `@mycrm/db`.
  Its `ALLOWLIST` only permits `context.ts` for `pool-call` and `api/src/main.ts` / `worker/src/main.ts` for `create-pool-import`. I did not change the test or work around it in code. The debugger must decide: add these two files to the allowlist (with the reasons: operator-only owner-role write; operator command entry point), or change the design.
- `plans/cli.db.test.ts` PLN-11 compares the global `audit_events` count before and after; it fails when other `.db.test.ts` files run in parallel and write audit rows (seen 8 vs 14 in a full run; it passes alone). Suggest counting only rows for workspaces unrelated to other tests, or dropping the global count.

## Docs to update
- `docs/platform-notes.md`: "`npm run plan:set -- <workspace-uuid> <plan>` connects as the `DATABASE_URL` owner role, so the audit trigger records the change as `system`; `mycrm_app` cannot update `workspaces.plan`. `workspaces` and `audit_events` force RLS, so the update and its audit row work only while the owner role is superuser or has bypassrls (hosting gate #30); otherwise it prints 'workspace not found' and exits 1."

## Debugging
1. WSP-03 (`workspaces/context.test.ts`): hits `workspaces/plan.ts` (`pool-call`) and `plans/cli.ts` (`create-pool-import`). Root cause: the approved design needs an owner-role write (`mycrm_app` has no update grant on `workspaces.plan`) and an operator command that builds its own pool. Verdict: test (allowlist data). Change: added both files to `ALLOWLIST` with their reasons; no other file is allowed.
2. PLN-11 (`plans/cli.db.test.ts`): the global `audit_events` count moved (15110 to 15112) because other `.db.test.ts` files run in parallel and write audit rows. The command writes nothing (the update matches no row). Verdict: test. Change: the before/after count is scoped to rows where `workspace_id` or `row_id` is the unknown id.
