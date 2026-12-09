## Test concerns

`release.test.ts` (CAP-63, CAP-65, CAP-69) conflicts with `workspaces/context.test.ts` (WSP-03).

- The CAP unit tests pass `runReleaseTick` a fake pool that has only `query` (`poolListing`, `failingPool`). So `listHeldWorkspaces` has to call `pool.query(...)` directly.
- WSP-03 fails any non-test file under `apps/api/src` that calls `<name containing pool|db>.query(` or `.connect(`, except `workspaces/context.ts`. `capture/release.ts` is flagged `pool-call`.
- The established pattern (`listSyncTargets` in connections) uses `withAppRole(pool, c => c.query(...))`. That needs `pool.connect`, which the fake pool does not have, so CAP-63/65/69 would fail.
- Passing both needs an alias such as `const q = opts.pool; q.query(...)`, which would dodge the WSP-03 scan. I did not do that.

Current state: the code is implemented with `pool.query`. All CAP-60 to CAP-69 tests pass (the migration has been applied); only WSP-03 fails.

Needed from the debugger, one of:
1. Change the CAP unit-test fakes to provide `connect` (a client with `query`), and use `withAppRole` in `listHeldWorkspaces`.
2. Add `capture/release.ts` to the WSP-03 allowlist for `pool-call`.

Option 1 is correct. `list_held_workspaces()` is granted to `mycrm_app` only, and the worker pool is the owner pool, so `pool.query` as the owner does not match the CAP-60 intent (execute as `mycrm_app`).

## Summary

- Migration `0022_capture_held_workspaces.sql`: `list_held_workspaces()` (security definer, execute to `mycrm_app` only) and the retryable partial index.
- `capture/store.ts`: `listHeldSourceIds` (oldest first, limited, final verdicts skipped).
- `capture/release.ts`: `listHeldWorkspaces`, `runReleaseTick` (isolated per item and per workspace, reports ids and code only), `createCaptureRouter` (platform router).
- `apps/worker/src/tick.ts`: `createTick` runs the jobs in order with a no-overlap flag. `main.ts` builds one release store and adds a `capture-release` job after the sync. `@mycrm/ai` added to the worker dependencies. The old `syncing` flag is replaced by `createTick`.
- Verified by `release.db.test.ts` (CAP-60, 61, 62, 64, 66, 68), `release.test.ts` (CAP-63, 65, 69) and `apps/worker/src/release.test.ts` (CAP-67).

## Docs to update

None.

## Debugging

**Failure:** `WSP-03 no API module queries the pool outside the context helpers` flagged `capture/release.ts` (`pool-call`).

- **Root cause:** `listHeldWorkspaces` called `pool.query` directly. The pattern in the codebase (`listSyncTargets`) uses `withAppRole`. That also matches CAP-60: `list_held_workspaces()` is granted to `mycrm_app` only, and the worker pool is the owner pool.
- **Verdict:** code, plus the test fakes that assumed the wrong call shape (option 1 from Test concerns). No allowlist change, no alias.
- **Changes:**
  - `capture/release.ts`: `listHeldWorkspaces` now runs `select list_held_workspaces()` inside `withAppRole(pool, ...)`.
  - `capture/release.test.ts`: the fake pools (`poolListing`, `failingPool`) now provide `connect` returning a client with `query` and `release`. `failingPool` throws only on the `list_held_workspaces` query. No assertion changed.
  - `capture/release.db.test.ts` (CAP-60): passes the real pool to `listHeldWorkspaces` instead of a query-only wrapper, since `withAppRole` sets the role itself. The unused `asApp` helper is removed. Assertions are unchanged.
- **Evidence:** `npm run check` passes (87 files, 380 tests, lint and types clean). I did not run `pack-gates.sh`: the shell denied it.
