## Tests (first)
- [x] `apps/api/src/capabilities/capture/release.db.test.ts` (CAP-60, 61, 62, 64, 66, 68)
- [x] `apps/api/src/capabilities/capture/release.test.ts` (CAP-63, 65, 69)
- [x] `apps/worker/src/release.test.ts` (CAP-67)

## Database
- [x] Migration `NNNN_capture_held_workspaces.sql` (next free number on main) with `list_held_workspaces()` and the retryable partial index

## Capture
- [x] `listHeldSourceIds` in `capture/store.ts`; `listHeldWorkspaces`, `runReleaseTick`, `createCaptureRouter` in `capture/release.ts`; export through `capture/index.ts`

## Worker
- [x] `apps/worker/src/main.ts`: build the router, run sync then release each tick; `@mycrm/ai` dependency in `apps/worker/package.json`
