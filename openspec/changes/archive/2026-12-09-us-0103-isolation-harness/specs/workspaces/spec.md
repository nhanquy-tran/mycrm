## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

### Requirement: WSP-60 The harness finds every tenant table from the catalog
The isolation harness SHALL list every base table in the checked schema that has a `workspace_id` column by reading the Postgres catalog. Every tenant table MUST have a row fixture; a table without one MUST fail the harness with its name.

#### Scenario: WSP-60 a new tenant table without a fixture fails the harness
- **GIVEN** a scratch schema with a table `widgets (id uuid, workspace_id uuid)` that has RLS and policies but no fixture
- **WHEN** the harness runs on that schema
- **THEN** it reports "no fixture for widgets"

### Requirement: WSP-61 Tenant tables force row-level security for a non-owner app role
Every tenant table MUST have row-level security enabled and forced, and a policy for each command (select, insert, update, delete) that `mycrm_app` is granted. `mycrm_app` MUST NOT own any tenant table, be a superuser or have `bypassrls`.

#### Scenario: WSP-61 missing force or missing policy is reported
- **GIVEN** a scratch table with RLS enabled but not forced, and another where `mycrm_app` has a delete grant but no delete policy
- **WHEN** the harness runs on the scratch schema
- **THEN** it reports "rls not forced" for the first and "no delete policy" for the second

#### Scenario: WSP-61 an app role that owns a table is reported
- **GIVEN** a scratch tenant table owned by `mycrm_app`
- **WHEN** the harness runs on the scratch schema
- **THEN** it reports that `mycrm_app` owns that table

### Requirement: WSP-62 Cross-workspace reads return nothing
As the app role with `app.workspace_id` set to workspace A, a select on any tenant table MUST return no row of workspace B, even when filtering on B's id.

#### Scenario: WSP-62 workspace A cannot read workspace B rows
- **GIVEN** a fixture row for workspace A and one for workspace B in every tenant table of `public`
- **WHEN** the harness selects `where workspace_id = B` as the app role in workspace A
- **THEN** every table returns zero rows

### Requirement: WSP-63 Cross-workspace inserts fail
As the app role in workspace A, an insert of a row with `workspace_id` B MUST fail on every tenant table.

#### Scenario: WSP-63 inserting a row for workspace B is denied
- **GIVEN** the app role in workspace A
- **WHEN** the harness inserts a copy of B's fixture row with `workspace_id` B into each tenant table
- **THEN** every insert fails with SQLSTATE 42501

### Requirement: WSP-64 Cross-workspace updates, moves and deletes change nothing
As the app role in workspace A, updates and deletes of workspace B rows MUST affect no row, and moving an A row to workspace B MUST be denied.

#### Scenario: WSP-64 update and delete of B rows affect nothing
- **GIVEN** fixture rows for A and B in every tenant table
- **WHEN** the app role in workspace A updates and deletes `where workspace_id = B`
- **THEN** each statement affects zero rows or is denied with 42501, and B's rows are unchanged when read as the owner

#### Scenario: WSP-64 moving a row to another workspace is denied
- **GIVEN** a fixture row of workspace A
- **WHEN** the app role in workspace A updates its `workspace_id` to B
- **THEN** the update affects zero rows or fails with 42501 on every tenant table

### Requirement: WSP-65 No workspace set means nothing visible
As the app role with `app.workspace_id` unset or empty, every tenant table MUST return zero rows without raising an error.

#### Scenario: WSP-65 unset and empty workspace see nothing
- **GIVEN** fixture rows for A and B
- **WHEN** the app role counts rows of each tenant table with no `app.workspace_id`, then with it set to `''`
- **THEN** every count is 0 and no statement errors

### Requirement: WSP-66 Tables without a workspace need a reason
Every base table in `public` without `workspace_id` MUST be on the harness allowlist with a written reason; any other such table MUST fail the harness.

#### Scenario: WSP-66 an unlisted table without workspace_id fails
- **GIVEN** a scratch table `notes (id uuid, body text)` not on the allowlist
- **WHEN** the harness runs on the scratch schema
- **THEN** it reports "no workspace_id and not allowlisted: notes"

### Requirement: WSP-67 The harness runs in CI and never skips there
The isolation suite SHALL run in CI against the Postgres service. When `CI` is set and `DATABASE_URL` is missing, the suite MUST fail instead of skipping.

#### Scenario: WSP-67 missing database in CI fails the suite
- **GIVEN** `CI=true` and no `DATABASE_URL`
- **WHEN** the isolation suite's setup runs
- **THEN** it throws "DATABASE_URL is required in CI"
