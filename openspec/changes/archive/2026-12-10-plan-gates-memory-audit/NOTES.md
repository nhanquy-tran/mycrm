# Notes
Feature map: US-1502 is only partly delivered here (review and export enforcement); autonomy limits and usage display stay open.

## Summary
- `plans/plan.ts`: `getWorkspacePlanWith(client)` reads the plan on the caller's client (workspace from `app.workspace_id`) through `parsePlan`; `getWorkspacePlan` calls it (PLN-33).
- `memory/review.ts`: `POST /playbook/review` checks `weeklyMemoryReview` before any claim (403 `plan_limit`, 503 on read failure); `runPlaybookReview` checks it after the claim and ends Free rows `skipped`/`plan_limit` with no model call; `skipPlanCheck` is tests-only (PLN-25, PLN-26).
- `audit/index.ts`, `audit/export.ts`: `GET /audit/export` (401, 403, 503, 403 `plan_limit`, 400, then export), `exportBatch` keyset reads, `csvCell`, `streamAuditCsv` (first batch read before headers; later failure errors the stream), one `audit_export` event inserted before streaming (PLN-27..32).
- Verified by `npm run check` (1042 tests pass) and `npm run build`. The `.db.test.ts` files for this change ran in 1.4 s in this session; I could not confirm `DATABASE_URL` was set, so they may have been skipped. CI runs them.
- `pack-gates.sh` was not run: the shell denied it.

## Docs to update
None.

## Debugging
- **PLN-08 changing the plan writes one audit event** (`apps/api/src/capabilities/workspaces/set-plan.db.test.ts:46`), verdict: **test**.
  - Root cause: `planAudits` selected audit rows with no `order by`. Creating the workspace also writes an `insert` event with `plan` in `changed_columns`, so the query returns two rows after `setPlan`; `after[after.length - 1]` was whichever row Postgres returned last, here the `insert`. The count check (`after.length - before === 1`) passed.
  - Evidence: failure showed `operation: "insert"` received vs `"update"` expected; `audit_events.id` is an identity column (`0007_audit_log.sql`). Nothing in this change touches `setPlan` or the audit trigger.
  - Change: appended `order by id` to the query in `planAudits`. No assertion changed.
- `npm run check` passes (247 files, 1042 tests). `pack-gates.sh` was denied by the shell and not run.
