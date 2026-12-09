# Notes: us-0702-decision-inbox

## Summary

- Migration `packages/db/migrations/0035_proposals.sql`: `proposals` table (owner decisions), checks, RLS, column grants, transition trigger, audit trigger, dedupe and inbox indexes.
- `decisions/proposals.ts`: `createProposal`, `registerHandler` (one per class), `StaleProposalError`.
- `decisions/decide.ts`: approve and reject in one workspace transaction (row lock, `admit`, savepoint, handler, stale path to `rejected`).
- `decisions/inbox-routes.ts`: `GET /proposals`, single and batch approve/reject; mounted from `decisionsRoutes` (already wired in `app.ts`, so no `main.ts` change was needed).
- Verified by `proposals.db.test.ts`, `proposals.routes.test.ts` and the isolation harness fixture, all passing against the real database (DEC-30 to DEC-39).

## Test concerns

None open. The WSP-03 and module-boundary hits on the old `proposals.fixtures.ts` are resolved below.

## Debugging

- **WSP-03 "no API module queries the pool outside the context helpers"**
  - Root cause: the scan walks every non-`*.test.ts` file under `apps/api/src`. `decisions/proposals.fixtures.ts` is a test helper that is not named `*.test.ts`, and it seeds users and workspaces with the owner pool (`pool.query`). The scan therefore flagged it as `pool-call`. No production file is flagged.
  - Evidence: `check.log` shows the single hit `api/src/capabilities/decisions/proposals.fixtures.ts` with rule `pool-call`. The same scan passes for every `.db.test.ts` file because the scan skips them.
  - Verdict: test. The rule is meant for production code, and the fixture legitimately needs the owner role to insert `users`, `workspaces` and `workspace_members` (there is no workspace context before the workspace exists).
  - Change: `apps/api/src/capabilities/workspaces/context.test.ts`. I added the fixture path to `ALLOWLIST["pool-call"]` with a reason comment. No assertion was removed or loosened; the scan still flags any other file.
- `npm run check` passes (652 tests). `pack-gates.sh` was not run (the shell refused the command).
- **Fix round (lead's fixer)**: the allowlist entry above did not satisfy the module-boundary gate (`factory / pack-ci`: the fixture writes `users`, `workspaces`, `workspace_members` and `companies`, owned by other capabilities). The fixture is now `proposals-kit.test.ts`, following the existing `testkit.test.ts` / `merge-kit.test.ts` pattern (excluded as a suite in `apps/api/vitest.config.ts`), so both scans treat it as test code. The `context.test.ts` allowlist is back to its original state.
- Batch isolation: each batch id now runs in its own savepoint (`decideInSavepoint`), rolled back after an `unavailable` refusal so later ids still run; a thrown database error still answers 503 (DEC-39). The handler savepoint is released after a rollback.

## Docs to update

None.
