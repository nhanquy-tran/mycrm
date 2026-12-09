## Tests (first)
- [ ] `apps/api/src/capabilities/capture/release.db.test.ts` (CAP-60, 61, 62, 64, 66, 68)
- [ ] `apps/api/src/capabilities/capture/release.test.ts` (CAP-63, 65, 69)
- [ ] `apps/worker/src/release.test.ts` (CAP-67)

## Database
- [ ] Migration `NNNN_capture_held_workspaces.sql` (next free number on main) with `list_held_workspaces()` and the retryable partial index

## Capture
- [ ] `listHeldSourceIds` in `capture/store.ts`; `listHeldWorkspaces`, `runReleaseTick`, `createCaptureRouter` in `capture/release.ts`; export through `capture/index.ts`

## Worker
- [ ] `apps/worker/src/main.ts`: build the router, run sync then release each tick; `@mycrm/ai` dependency in `apps/worker/package.json`
