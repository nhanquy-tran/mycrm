# Design: harden the workspace context

## Decisions a builder could get wrong

- **Release with the error only when rollback fails.** In the `catch`, try `rollback`; if it throws, remember that error and call `client.release(rollbackError)` in `finally` (pg-pool destroys a client released with a truthy argument). If rollback succeeds, or there was no error, call `client.release()` with no argument. Release exactly once on every path; never release inside `catch` and again in `finally`.
- **The callback's error is still the one rethrown** (WSP-09); the rollback error only decides how the client is released.
- **Commit that reports ROLLBACK.** Postgres answers `commit` in an aborted transaction (for example after the callback swallowed a failed statement) with command tag `ROLLBACK` and no error. Check the `command` of the commit result; if it is `ROLLBACK`, throw an `Error` whose message says the transaction was rolled back. The client is then outside a transaction, so the catch path's rollback succeeds (with a warning) and the client is released normally.
- **The scan lives in `context.test.ts`** as a small matcher (file text plus relative path in, list of `{ rule, file }` out) so the WSP-03 self-test can feed it fixture strings. The allowlist is a literal map in the test: `capabilities/workspaces/context.ts` for pool calls and role or setting SQL and the type-only `pg` import; `apps/api/src/main.ts` and `apps/worker/src/main.ts` for the `createPool` import. Each entry has a one-line reason.
- **Type-only imports are allowed.** `import type pg from "pg"` and `import { type X } from "pg"` are not hits; `import pg from "pg"`, `import { Pool } from "pg"` and `import { createPool } from "@mycrm/db"` are. Match `createPool` in a non-type import from any module.
- **Role and setting SQL** is matched case-insensitively with flexible whitespace: `reset\s+role`, `set\s+(local\s+)?role`, `set\s+session\s+authorization`, `set_config\(\s*'app\.workspace_id'`, `set\s+(local\s+)?app\.workspace_id`. A bare `set_config($1, ...)` with a non-literal name is not caught by the scan; context.ts is the only code that sets `app.workspace_id`, and review checks dynamic names.
- **Both source roots.** The scan walks `apps/api/src` and `apps/worker/src`, skipping `*.test.ts(x)`. Paths are reported with forward slashes relative to `apps/`.
- **WSP-04 statements each run in their own `withWorkspace` call**, because the first failure aborts the transaction. Use owner-inserted rows for A, B and the viewer so updates and deletes target real rows; check the rows afterwards as the owner.
- **WSP-07 failure case** uses its own `pg.Pool` with `max: 1`, like the existing WSP-07 test, and ends it in `finally`.

## Data model

None. No migration, table, column, grant or stored data changes. WSP-01's new scenario checks what `0002_workspaces.sql` already sets up (role created `nologin` with default `nosuperuser nobypassrls`, only `select` granted); it fails if a database was prepared with a pre-existing privileged `mycrm_app`.

## Access

- Read: unchanged; `workspaces_select`, `workspace_members_select` and `users_select` policies for `mycrm_app` (0002).
- Write: nobody as `mycrm_app` (no grants); WSP-04 now proves it for insert, update and delete on all three tables.
- Filter: `app.workspace_id`, set transaction-locally by `withWorkspace` only.
- Volume: no new reads.
- Access columns: `workspace_members.role` and `workspace_id`; the app role cannot change them (WSP-04).

## Contracts

None. `withWorkspace` and `withAppRole` keep their signatures and exports in `index.ts`. Behaviour change for callers: a callback that swallows a failed statement now gets a rejection at commit instead of a silent success with nothing written. No caller exists yet besides tests.

## Failure modes

- **Rollback fails** (connection broken, server gone): the client is destroyed by the pool; the next request gets a fresh connection with no role or setting; the callback's error is rethrown (WSP-09, WSP-07).
- **Commit fails with an error**: same catch path as a callback error.
- **Commit reports ROLLBACK**: rejects; nothing is returned as if written (WSP-09).
- **`pool.connect` fails**: rejects before any transaction; nothing to release (unchanged).
- **`set local role` or `set_config` fails**: catch path; transaction rolled back or client destroyed (unchanged, now with the destroy path).
- **Scan false positive** (a legitimate new file matches): the test fails closed and names the file and rule; the fix is to route through the helpers or add an allowlist entry with a reason in review.

## Alternatives

- **Always release with the error after any callback failure.** Simpler, but destroys healthy connections on every ordinary error (validation, not found), churning the pool. Not chosen; only a failed rollback leaves the connection in an unknown state.
- **`discard all` or `reset role` before release instead of destroying.** Would itself need a working connection, which is exactly what a failed rollback calls into question. Not chosen.
- **An ESLint rule (`no-restricted-syntax`, `no-restricted-imports`) instead of a test scan.** Catches more shapes through the AST, but adds lint config outside this capability and still misses SQL strings. Possible later; the test keeps the rule next to the requirement.
- **A separate login role for the API** so the owner pool does not exist in the app process. Removes the bypass class entirely but needs credentials, deployment and an ADR. Out of scope.

## ADR impact

Follows ADR-0001 (we secure our own Postgres) and CLAUDE.md rules 2 and 7 (workspace isolation, fail closed). No new or changed ADR.

## Other open changes

`us-0103-isolation-harness` (#8) also modifies `workspaces` but adds new requirements (WSP-60 to WSP-67) in `packages/db/src/testing` and `packages/db/src/isolation.db.test.ts`; it touches none of this change's files or requirements, so the build order does not matter.

`us-0201-google-connect` (#17) sets `app.user_id` and `us-0104-single-workspace-mode` (#9) sets `app.mode` through a helper client that is already `mycrm_app` inside a workspace transaction; the scan flags only `set_config('app.workspace_id'` outside `context.ts`, so both stay allowed.
