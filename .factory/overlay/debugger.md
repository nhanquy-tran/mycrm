# mycrm rules for the debugger (same as the developer)

These come from fix rounds on day 1. Check each one before you open the PR.

- **New environment variable:** add the name to `.env.example` (name only) and give it a dev-only default in `docker-compose.yml` beside `SESSION_SECRET`, or `stack-smoke` fails when the API refuses to start. Add a line to `docs/platform-notes.md`.
- **New workspace package import:** if `apps/api` or `apps/worker` imports a `@mycrm/*` package for the first time, add it to that app's `package.json` dependencies and add `COPY packages/<name>/package.json packages/<name>/` to the `Dockerfile` before `npm ci`.
- **Module boundaries hold for tests too:** import another capability only through its `index.ts`, including test helpers. Shared test helpers go in the owning capability and are exported from its index (for example the router's `testing` namespace). Run `bash .factory/core/scripts/pack-gates.sh` before you finish.
- **New tenant table:** add its fixture to `packages/db/src/isolation.db.test.ts` (one per table; the harness fails without it), add the audit trigger (ADR 0010), and put `-- owner: <capability>` on the line before `create table`.
- **Database tests:** files that need Postgres end in `.db.test.ts` and skip without `DATABASE_URL`; CI runs them. Never drop a database `with (force)` while a pool is open; end pools first.
- **Pools:** use `createPool` from `@mycrm/db` (it has the `error` listener); a bare `pg.Pool` needs `pool.on("error", ...)`.
- **Archive:** if `openspec archive` aborts on a MODIFIED requirement, keep the existing scenario titles from `openspec/specs/` and add new scenarios instead of renaming old ones.
- **Tasks:** tick every task you finished in `tasks.md`; an unticked task is a review finding.
