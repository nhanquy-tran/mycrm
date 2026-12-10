## Database
- [x] Migration (next free number): `transcript_summaries` (status, attempts), RLS, grants, audit trigger, and `list_summary_workspaces()` (security definer, revoke from public, grant to `mycrm_app`).
- [x] Add it to the isolation-harness fixtures.

## API (`apps/api/src/capabilities/meetings`)
- [x] `meetingSummarise` task, `keepSupportedPoints`, `summariseTranscript`, `getSummary`.
- [x] Two routes in `meetingRoutes`; export from `index.ts`.
- [x] Add the `./meetings` export to `apps/api/package.json`.
- [x] Tests: `summary-task.test.ts`, `summary.db.test.ts`, `summary-routes.db.test.ts`, `summary-tick.db.test.ts`.

## Worker
- [x] `runSummariseTick` (workspaces from `list_summary_workspaces()`, then per-transcript `withWorkspace(..., system)`), taking the `ai` router, and its job in `apps/worker/src/main.ts`.
