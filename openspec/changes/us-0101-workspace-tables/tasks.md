## 1. Tests first

- [ ] 1.1 Write `apps/api/src/capabilities/workspaces/context.test.ts` (unit, fake pool and client): `WSP-08 rejects a workspace id that is not a uuid without querying`, `WSP-09 an error inside the context rolls back and releases the connection`, `WSP-03 no API module queries the pool outside the context helpers` (reads the files under `apps/api/src`, tests excluded).
- [ ] 1.2 Write `apps/api/src/capabilities/workspaces/rls.test.ts` (real Postgres from `DATABASE_URL`; seed as the owner with random ids, clean up in `afterAll`; skip only when both `DATABASE_URL` and `CI` are unset): `WSP-01 migration creates the tables with forced row-level security`, `WSP-02 rejects a membership role other than admin, member or viewer`, `WSP-02 rejects a second membership for the same user and workspace`, `WSP-03 denies reads from another workspace`, `WSP-03 queries inside the context helpers run as mycrm_app`, `WSP-04 app role cannot insert or change memberships`, `WSP-05 no workspace context returns no rows`, `WSP-06 a user is visible only to workspaces they belong to`, `WSP-07 workspace context does not leak to the next use of a pooled connection`.

## 2. Database

- [ ] 2.1 Add `packages/db/migrations/0002_workspaces.sql`: role `mycrm_app` (if absent) granted to `current_user`; the three tables with waiver and `-- owner: workspaces` comments; enable and force RLS; select policies; grants (design, Data model).
- [ ] 2.2 Run `npm run db:migrate` locally and `node .factory/core/packs/node-postgres/rls-check.mjs packages/db/migrations` with no findings.

## 3. API capability

- [ ] 3.1 Add `apps/api/src/capabilities/workspaces/context.ts` with `withWorkspace` and `withAppRole`; export them and `WorkspaceRole` from `apps/api/src/capabilities/workspaces/index.ts`.

## 4. Finish

- [ ] 4.1 Run `npm run check` and `npm run build`; fix every failure.
