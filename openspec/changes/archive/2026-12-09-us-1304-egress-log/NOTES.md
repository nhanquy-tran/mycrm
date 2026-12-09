# Notes: us-1304-egress-log

## Summary

- Migration `0009_ai_egress_log.sql`: table, index, forced RLS, select/insert/update policies, column-level update grant, no delete, audit trigger.
- `packages/ai/src/egress/`: `createEgressRecorder` (insert on start, update on finish, actor passed on both), `listEgress` (keyset cursor on the row id, limit 1..100). Recorder added to `recorders` in `platform.ts`.
- `apps/api/src/capabilities/ai-egress/routes.ts`: `GET /ai/egress` behind `requireRole("admin")`; mounted in `app.ts`, deps passed in `main.ts`.
- Verified: `egress.db.test.ts`, `recorder.test.ts` and `routes.test.ts` pass (9 tests, real Postgres); build passes.

## Test concerns

- `packages/db/src/isolation.db.test.ts` (WSP-60, WSP-61) fails: `ai_egress_log [fixture] no fixture for ai_egress_log`. That test keeps a fixture per tenant table (like `ai_spend_months` at line 44), and the new table needs one. I cannot edit test files, and the change's task list does not include this fixture. The test writer should add an `ai_egress_log` fixture (insert as the system actor, with all not-null columns). Until then `npm run check` fails on these two tests only; everything else passes.

## Docs to update

- ADR-0007: add the 13-month retention of `ai_egress_log` rows.

## Tasks

All tasks 1 to 4 are done. Task 5.1 (`npm run check` passing) is blocked by the concern above.

## Debugging

- **WSP-60 / WSP-61 (`packages/db/src/isolation.db.test.ts`)**
  - Root cause: the isolation harness requires one fixture per tenant table; the new `ai_egress_log` table had none (`ai_egress_log [fixture] no fixture for ai_egress_log`). The file's own comment says each change adds its entry.
  - Evidence: `green.log` and `check.log` show only these two failures; the migration, RLS, policies and grants pass every other catalog check.
  - Verdict: test (missing test data). The code is correct.
  - Change: added an `ai_egress_log` fixture (system actor, all not-null columns). It uses neutral provider, host and model strings because lint forbids model API hosts outside `packages/ai`. No assertion changed.
- Result: `npm run check` passes (50 files, 195 tests). Task 5.1 is unblocked.
