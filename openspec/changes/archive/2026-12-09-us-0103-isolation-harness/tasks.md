# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [x] 1.1 `packages/db/src/testing/harness.db.test.ts` (self-tests on a scratch schema): `WSP-60 a new tenant table without a fixture fails the harness`, `WSP-61 missing force or missing policy is reported`, `WSP-61 an app role that owns a table is reported`, `WSP-66 an unlisted table without workspace_id fails`.
- [x] 1.2 `packages/db/src/isolation.db.test.ts` (all tenant tables in `public`; holds the fixture map): `WSP-62 workspace A cannot read workspace B rows`, `WSP-63 inserting a row for workspace B is denied`, `WSP-64 update and delete of B rows affect nothing`, `WSP-64 moving a row to another workspace is denied`, `WSP-65 unset and empty workspace see nothing`, and `WSP-60 every tenant table in public has a fixture` and `WSP-61 every tenant table in public passes the catalog checks` (both expect no findings).
- [x] 1.3 `packages/db/src/testing/database-url.test.ts`: `WSP-67 missing database in CI fails the suite` (and locally the suite skips).

## 2. Harness (`packages/db/src/testing/`)

- [x] 2.1 Catalog reader: tenant tables, RLS flags, policies per command, privileges (column-level included), table owners, app role attributes.
- [x] 2.2 Behaviour checks in rolled-back transactions with `set local role` and `set_config('app.workspace_id', ..., true)`; insert copies skip identity and generated columns; updates use an updatable column (design).
- [x] 2.3 Allowlist `workspaces`, `users`, `user_identities`, `schema_migrations` with reasons. Fixtures for `workspace_members` and `sessions` go in the map in `packages/db/src/isolation.db.test.ts`, not under `testing/` (design, module check).
- [x] 2.4 `index.ts` exporting the harness for tests only; not re-exported from `packages/db/src/index.ts`.

## 3. CI

- [x] 3.1 CI already runs `npm run db:migrate` against the Postgres service before `npm run check:ci` (#2), so the suite only reads the migrated schema; `.github/` is protected and is not edited here.

## 4. Finish

- [x] 4.1 Run `npm run check` and `npm run build`; fix every failure.
