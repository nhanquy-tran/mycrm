## Plans
- [ ] `plans/index.ts`: export `getWorkspacePlanWith(client)` taking the caller's workspace-scoped `PoolClient`; `getWorkspacePlan` calls it
## Memory
- [ ] `review.ts`: plan check in the run-now route; plan check on by default (`skipPlanCheck` for tests only), using `getWorkspacePlanWith`; `skipped` `plan_limit` row
## Audit
- [ ] `audit/index.ts`: add `exportBatch` to `AuditStore` and its default implementation
- [ ] `audit/export.ts`: `csvCell`, `streamAuditCsv`; use `getWorkspacePlanWith`; mount `GET /audit/export` in `audit/index.ts` (`auditRoutes`)
## Tests
- [ ] `memory/review-plan.db.test.ts`; update the MEM-54 and MEM-55 tests in `memory/review.db.test.ts` so their workspaces are on Pro
- [ ] `plans/plans.db.test.ts` (PLN-33)
- [ ] `audit/export.db.test.ts`, `audit/export.test.ts`
