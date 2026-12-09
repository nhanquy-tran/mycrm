## Database
- [ ] Migration (next free number): `transcript_summaries`, RLS, grants, audit trigger.
- [ ] Add it to the isolation-harness fixtures.

## API (`apps/api/src/capabilities/meetings`)
- [ ] `meetingSummarise` task, `keepSupportedPoints`, `summariseTranscript`, `getSummary`.
- [ ] Two routes in `meetingRoutes`; export from `index.ts`.
- [ ] Tests: `summary-task.test.ts`, `summary.db.test.ts`, `summary-routes.db.test.ts`, `summary-tick.db.test.ts`.

## Worker
- [ ] `runSummariseTick` and its job in `apps/worker/src/main.ts`.
