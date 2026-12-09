# workspaces Specification

## Purpose
Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## Requirements

### Requirement: WSP-01 Workspace tables with forced row-level security
The database SHALL have `workspaces`, `users` and `workspace_members` tables, each with row-level security enabled and forced, readable by the non-owner role `mycrm_app`.

#### Scenario: WSP-01 migration creates the tables with forced row-level security
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class` for `workspaces`, `users` and `workspace_members`
- **THEN** each has `relrowsecurity` and `relforcerowsecurity` true and `mycrm_app` has `select` on it

### Requirement: WSP-02 Membership roles and uniqueness
A membership MUST have role `admin`, `member` or `viewer`, and a user SHALL have at most one membership per workspace, enforced by the database.

#### Scenario: WSP-02 rejects a membership role other than admin, member or viewer
- **GIVEN** a workspace and a user
- **WHEN** the owner inserts a membership with role `owner`
- **THEN** the insert fails with a check violation

#### Scenario: WSP-02 rejects a second membership for the same user and workspace
- **GIVEN** a user who is a member of workspace A
- **WHEN** the owner inserts another membership for the same user and workspace A
- **THEN** the insert fails with a unique violation

### Requirement: WSP-03 Reads limited to the current workspace
Under `withWorkspace`, the app role SHALL see only the workspace whose id is the context and only that workspace's memberships. Every query of the API MUST run inside `withWorkspace` or `withAppRole`, as `mycrm_app`.

#### Scenario: WSP-03 denies reads from another workspace
- **GIVEN** workspaces A and B, each with one member
- **WHEN** `withWorkspace(A)` selects all rows from `workspaces` and `workspace_members`
- **THEN** only workspace A and A's membership are returned

#### Scenario: WSP-03 queries inside the context helpers run as mycrm_app
- **GIVEN** a pool logged in as the database owner
- **WHEN** `withWorkspace(A)` and `withAppRole` each run `select current_user`
- **THEN** both return `mycrm_app`

#### Scenario: WSP-03 no API module queries the pool outside the context helpers
- **GIVEN** the source files under `apps/api/src` (tests excluded)
- **WHEN** the test scans them for `pool.query(` and `pool.connect(`
- **THEN** the only match is in `apps/api/src/capabilities/workspaces/context.ts`

### Requirement: WSP-04 App role cannot write tenancy rows
The app role MUST NOT insert, update or delete workspaces, users or memberships, including its own membership role.

#### Scenario: WSP-04 app role cannot insert or change memberships
- **GIVEN** a user who is a `viewer` in workspace A
- **WHEN** `withWorkspace(A)` updates that membership's role to `admin`, and separately inserts a membership for workspace B
- **THEN** both statements fail with a permission error and the role is still `viewer`

### Requirement: WSP-05 No workspace context sees nothing
Without a workspace context the app role SHALL see no rows, and an unset or empty setting MUST NOT raise an error.

#### Scenario: WSP-05 no workspace context returns no rows
- **GIVEN** workspaces A and B with members
- **WHEN** `withAppRole` selects from `workspaces`, `users` and `workspace_members`, and again after `set_config('app.workspace_id', '', true)`
- **THEN** every select returns zero rows and none raises an error

### Requirement: WSP-06 Users visible through membership
A user SHALL be visible in a workspace context only when they are a member of that workspace.

#### Scenario: WSP-06 a user is visible only to workspaces they belong to
- **GIVEN** user U is a member of A and B, and user V only of B
- **WHEN** `withWorkspace(A)` selects from `users`
- **THEN** U is returned and V is not

### Requirement: WSP-07 Transaction-local context
The workspace id and role SHALL be set per transaction so they never carry over to the next use of a pooled connection.

#### Scenario: WSP-07 workspace context does not leak to the next use of a pooled connection
- **GIVEN** a pool with one connection
- **WHEN** `withWorkspace(A)` completes and a plain query then runs on the same pool
- **THEN** `current_setting('app.workspace_id', true)` is null or empty and `current_user` is not `mycrm_app`

### Requirement: WSP-08 Invalid workspace id rejected
`withWorkspace` MUST reject a workspace id that is not a uuid before taking a connection.

#### Scenario: WSP-08 rejects a workspace id that is not a uuid without querying
- **GIVEN** a pool whose `connect` is a spy
- **WHEN** `withWorkspace` is called with `not-a-uuid`
- **THEN** it rejects and `connect` was never called

### Requirement: WSP-09 Failures roll back and release
An error in the callback SHALL roll back the transaction, release the connection and rethrow, even when the rollback fails.

#### Scenario: WSP-09 an error inside the context rolls back and releases the connection
- **GIVEN** a fake client whose callback throws and whose `rollback` also throws
- **WHEN** `withWorkspace(A, fn)` runs
- **THEN** it rejects with the callback's error, `rollback` was attempted and `release` was called once
