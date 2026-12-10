## Plans
- [x] `plans/index.ts`: export `getWorkspacePlanWith(client)` taking the caller's workspace-scoped `PoolClient`; `getWorkspacePlan` calls it
## Memory
- [x] `review.ts`: plan check in the run-now route; plan check on by default (`skipPlanCheck` for tests only), using `getWorkspacePlanWith`; `skipped` `plan_limit` row
## Audit
- [x] `audit/index.ts`: add `exportBatch` to `AuditStore` and its default implementation
- [x] `audit/export.ts`: `csvCell`, `streamAuditCsv`; use `getWorkspacePlanWith`; mount `GET /audit/export` in `audit/index.ts` (`auditRoutes`)
## Tests
- [x] `memory/review-plan.db.test.ts`; update the MEM-54 and MEM-55 tests in `memory/review.db.test.ts` so their workspaces are on Pro
- [x] `plans/plans.db.test.ts` (PLN-33)
- [x] `audit/export.db.test.ts`, `audit/export.test.ts`
