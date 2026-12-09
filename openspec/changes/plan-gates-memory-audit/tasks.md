## Plans
- [ ] `plans/index.ts`: export a `getWorkspacePlan` form taking the caller's workspace-scoped `PoolClient`
## Memory
- [ ] `review.ts`: plan check in the run-now route; plan check on by default (`skipPlanCheck` for tests only), using the client form of `getWorkspacePlan`; `skipped` `plan_limit` row
## Audit
- [ ] `audit/export.ts`: `csvCell`, `streamAuditCsv`; use the client form of `getWorkspacePlan`; mount `GET /audit/export` in `audit/index.ts` (`auditRoutes`)
## Tests
- [ ] `memory/review-plan.db.test.ts`; update the MEM-54 and MEM-55 tests in `memory/review.db.test.ts` so their workspaces are on Pro
- [ ] `audit/export.db.test.ts`, `audit/export.test.ts`
