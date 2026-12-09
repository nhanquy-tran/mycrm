# Design: workspace isolation harness

Builds on #2 (`workspaces`, `users`, `workspace_members`, role `mycrm_app`), #3 (`user_identities`) and #4 (`sessions`). In CI the pool logs in as the database owner, a superuser, which may `set role mycrm_app`.

## Decisions a builder could get wrong

- Discovery: `information_schema.columns` joined to `pg_class` where `table_schema = $schema`, `column_name = 'workspace_id'`, `relkind in ('r', 'p')`. The schema is a parameter (default `public`) so the self-tests can point the harness at a scratch schema.
- The harness connects as the owner (the `DATABASE_URL` role, which runs migrations) to insert fixtures, then runs every check inside `begin; set local role mycrm_app; select set_config('app.workspace_id', $A, true); ...; rollback`. It never commits, so it leaves no rows behind and can run against a shared CI database.
- Denial counts as any of: zero rows affected, SQLSTATE `42501` (RLS violation or missing grant). Any other error, or a row of workspace B returned or changed, fails with the table name and the operation. Tables where `mycrm_app` has no grant for a command (the tenancy tables of #2 are read-only, the audit log of #10 has no update or delete) pass that check through 42501.
- Insert copy: the harness reads B's fixture row as the owner and inserts it as the app role with every column except identity and generated ones (`pg_attribute.attidentity <> ''` or `attgenerated <> ''`); an explicit value for a `generated always` identity column (as in #10's `audit_events.id`) raises `428C9` before row-level security is checked, which would be a false finding. RLS `with check` runs before unique and foreign-key checks, so the duplicate primary key does not mask the denial.
- Update: the statement sets one column that `mycrm_app` may update (read from `information_schema.column_privileges`, which also lists column-level grants such as `update (revoked_at)` of #4 and #6) to itself `where workspace_id = B`; with no updatable column it sets `workspace_id = workspace_id` and passes through 42501. This way a table with a column grant proves its RLS `using` clause, not just the missing grant.
- "Move" means updating a row of workspace A to `workspace_id = B`; it must be denied by `with check` or by the missing grant.
- Unset: a fresh transaction without `app.workspace_id`, and one with it set to `''`; `select count(*)::int` must be 0 and must not throw.
- Fixtures live in one map keyed by table name, defined in the test file `packages/db/src/isolation.db.test.ts` and passed to `checkIsolation`; each fixture inserts one row for a workspace id and returns the row's primary key. Parent rows (for example a user for a membership) are created inside the fixture. They must live in a `*.test.ts` file: the factory's module check (`.factory/core/scripts/module-check.mjs`, owners on) refuses literal `insert into <table>` in non-test code outside the table's owner capability, and `packages/db/src/testing/` is its own capability. The harness code under `testing/` builds its statements from catalog names and holds no literal table writes. Later changes add their fixture to that same map.
- Self-tests create a scratch schema with deliberately broken tables (no force, no policy, owned by the app role) and assert the harness reports each one. The policy check compares `pg_policy` commands with `has_any_column_privilege('mycrm_app', table, command)` for select, insert and update (so column-level grants count) and `has_table_privilege` for delete. They drop the scratch schema in `finally`.
- Skipping: without `DATABASE_URL` the suite is skipped locally; if `process.env.CI` is set, the suite fails with "DATABASE_URL is required in CI".

## Data model

None. No migration. The harness reads `pg_class`, `pg_policy`, `pg_roles` and `information_schema`; it writes only inside rolled-back transactions and the scratch schema.

## Access

- Read: the test reads the catalog as the owner and tenant rows as the app role under RLS.
- Write: fixtures insert as the owner inside a transaction that is rolled back.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every tenant policy is what the harness proves.
- Volume: one or two rows per table per run.
- Access columns: `workspace_id` on every tenant table; the move check proves `mycrm_app` cannot change it to another workspace.

## Contracts

- Exported from `packages/db/src/testing/index.ts` (test-only, not from the package's runtime index): `tenantTables`, `checkIsolation`, the fixture map type `IsolationFixtures` and the reasoned allowlist of non-tenant tables.
- `checkIsolation` returns a list of findings (`table`, `check`, `detail`); the test asserts the list is empty and prints it when not.

## Failure modes

- Database unreachable in CI: the suite fails (no silent skip).
- A fixture throws: the finding names the table and the error; the suite fails.
- A tenant table without a fixture: a finding "no fixture for <table>"; the suite fails.
- Scratch schema left behind after a crash: the self-test drops it with `if exists` before creating it.

## Alternatives

- Hand-written isolation tests per table: easy to forget for a new table, which is the bug US-0103 exists to stop.
- Generating rows from column types instead of fixtures: no code per table, but breaks on foreign keys and check constraints; a one-function fixture per table is simpler and also documents the table.
- Static check only (RLS flags and policies in the catalog): misses a policy whose expression is wrong; the behaviour checks catch that.

## ADR impact

- Follows ADR-0001 (Postgres, CI service) and the pack platform notes on testing isolation as the app role.
- No new ADR.
