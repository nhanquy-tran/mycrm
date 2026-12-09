# Notes: us-0104-single-workspace-mode

## Test concerns

- `apps/api/src/capabilities/workspaces/sign-in-db.test.ts` (WSP-15 to WSP-17, 4 tests) calls `sign_in_with_identity` directly without setting `app.mode`, so with the new fail-closed rule (WSP-76) it raises `mode_not_set`. Task 3.1a and the design say these tests get a setup-only change (`select set_config('app.mode', 'multi', true)` in the same transaction, in its `signIn` helper at line ~44). I cannot edit test files, so the suite stays red until the debugger or test writer adds that line. No assertion needs to change. I did not work around it in the code (an unset mode must stay refused).
- `single-mode.db.test.ts` passes alone, but in one full `npm run check` run vitest reported an unhandled "terminating connection due to administrator command" (57P01) from a client on the scratch database, raised when `afterAll` runs `drop database ... with (force)`. It did not reproduce when the file ran on its own. If it recurs, the test should end all its clients (or drop without `force`) before dropping.

## Not done (tool refused)

- `.env.example`: add the line `MYCRM_MODE=` (the tools refuse edits to `.env*`). Names only, no value.

## Summary

- `mode.ts`: `readMode` (unset or empty is `multi`; anything else but `single`/`multi` throws) and `signInWithIdentity(client, mode, identity)`, which sets `app.mode` with `set_config(..., true)` then calls the SQL function. The Google callback now uses it, passes `mode` from `createApp` (default `multi`) and maps `signups_closed` to `/sign-in?error=signups_closed`; `mode_not_set` falls to `unavailable`. `main.ts` reads the mode before `serve`.
- Migration `0006_single_workspace_mode.sql` replaces `sign_in_with_identity` (same signature and grants): `mode_not_set` check first; in `single` mode a user without a membership takes an advisory lock and is refused with `signups_closed` if any workspace exists (the whole transaction rolls back, so nothing is left behind).
- `SignInPage.tsx` message for `signups_closed`; `docker-compose.yml` api `MYCRM_MODE: ${MYCRM_MODE:-single}`.
- Verified by: `mode.test.ts` (WSP-70), `single-mode.db.test.ts` against a scratch database (WSP-71 to WSP-73, WSP-76), `single-mode.test.ts` (WSP-73 callback), `SignInPage.test.tsx` (WSP-74), `compose.test.ts` (WSP-75).

## Docs to update

- `docs/platform-notes.md`: `sign_in_with_identity` needs `app.mode` set in the transaction; call it only through `signInWithIdentity`.

## Debugging

- **sign-in-db.test.ts (WSP-15 x2, WSP-16, WSP-17): 4 failures, `mode_not_set`.**
  - Root cause: the tests call `sign_in_with_identity` without `app.mode`; WSP-76 makes an unset mode fail closed.
  - Evidence: green.log shows `mode_not_set` raised at `sign-in-db.test.ts:45` (RAISE in the function, line 11).
  - Verdict: test (setup only). Spec WSP-76 requires the refusal, and the code is correct.
  - Change: added `await c.query("select set_config('app.mode', 'multi', true)")` in the `signIn` helper before the call. No assertion changed.
- **Unhandled 57P01 "terminating connection due to administrator command" from single-mode.db.test.ts.**
  - Not reproduced: the local run has no DATABASE_URL, so the DB suites were skipped. I made no speculative change.
  - Hypothesis (untested): a client on the scratch database is still open when `drop database ... with (force)` runs. If it recurs in CI, drop without `force` after `pool.end()`, or end all clients first.
  - Verdict: unresolved, no change.
- `npm run check` passes locally (35 files, 145 tests; DB suites skipped without DATABASE_URL).
