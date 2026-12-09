## Database
- [ ] Migration (next free number): `transcript_summaries` (status, attempts), RLS, grants, audit trigger, and `list_summary_workspaces()` (security definer, revoke from public, grant to `mycrm_app`).
- [ ] Add it to the isolation-harness fixtures.

## API (`apps/api/src/capabilities/meetings`)
- [ ] `meetingSummarise` task, `keepSupportedPoints`, `summariseTranscript`, `getSummary`.
- [ ] Two routes in `meetingRoutes`; export from `index.ts`.
- [ ] Add the `./meetings` export to `apps/api/package.json`.
- [ ] Tests: `summary-task.test.ts`, `summary.db.test.ts`, `summary-routes.db.test.ts`, `summary-tick.db.test.ts`.

## Worker
- [ ] `runSummariseTick` (workspaces from `list_summary_workspaces()`, then per-transcript `withWorkspace(..., system)`), taking the `ai` router, and its job in `apps/worker/src/main.ts`.
