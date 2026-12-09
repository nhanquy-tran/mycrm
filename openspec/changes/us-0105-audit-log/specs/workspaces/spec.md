## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

### Requirement: WSP-80 Every write on a workspace table is audited
Every insert, update and delete on an audited table SHALL write one `audit_events` row in the same transaction with the workspace, actor kind, actor id, operation, table, row id and changed column names.

#### Scenario: WSP-80 an update records the actor and changed columns
- **GIVEN** an admin of workspace A acting as person P through the workspace helper
- **WHEN** they revoke an invitation
- **THEN** one event exists in A with actor `person` P, operation `update`, table `invitations`, the invitation id and changed columns `["revoked_at"]`

#### Scenario: WSP-80 inserts and deletes are recorded
- **GIVEN** the owner role inserts and then deletes a `workspace_members` row with actor `system` set
- **WHEN** the events of that workspace are read
- **THEN** there is one `insert` and one `delete` event for that user id, both with actor `system`

#### Scenario: WSP-80 a first sign-in is recorded as system and still succeeds
- **GIVEN** a Google subject never seen before and no actor set (with `app.mode` set to `multi` in the transaction)
- **WHEN** `sign_in_with_identity` runs as `mycrm_app`
- **THEN** it returns the new user and workspace, and the new workspace has an `insert` event for `workspaces` and one for `workspace_members`, both with actor `system`

### Requirement: WSP-81 Audit events cannot be changed or removed
`audit_events` MUST be append-only: `mycrm_app` MUST have no update, delete or truncate privilege, and an update, delete or truncate by any role, including the owner, MUST fail.

#### Scenario: WSP-81 the app role cannot update or delete events
- **GIVEN** an event in workspace A
- **WHEN** `mycrm_app` in workspace A updates it and deletes it
- **THEN** both fail with SQLSTATE 42501 and the event is unchanged

#### Scenario: WSP-81 the owner cannot rewrite history either
- **GIVEN** an event in workspace A
- **WHEN** the owner role runs update, delete and truncate on `audit_events`
- **THEN** each statement fails and the event is unchanged

### Requirement: WSP-82 Every audited write names its actor
The actor kind MUST be `person`, `agent` or `system`; `person` and `agent` MUST have an actor id and `system` MUST NOT. A write by `mycrm_app` without an actor MUST fail and change nothing.

#### Scenario: WSP-82 a missing or invalid actor fails closed
- **GIVEN** `mycrm_app` in workspace A with no `app.actor_kind`, and separately with `app.actor_kind` set to `robot`, or to `person` without `app.actor_id`
- **WHEN** it inserts an invitation in each case
- **THEN** every insert fails (the missing actor with "audit actor not set") and no invitation or event exists

### Requirement: WSP-83 The log records column names, never values
An event MUST NOT contain any value of the changed row other than its row id.

#### Scenario: WSP-83 an invitation insert stores no email or hash
- **GIVEN** an admin creating an invitation for `sam@example.com`
- **WHEN** the resulting event is read as JSON
- **THEN** it contains the column names `email` and `token_hash` but neither `sam@example.com` nor the hash value

### Requirement: WSP-84 Audit events are limited to their workspace
`audit_events` MUST have forced row-level security limited to `app.workspace_id`; with no workspace set nothing is visible.

#### Scenario: WSP-84 another workspace and no workspace see nothing
- **GIVEN** events in workspaces A and B
- **WHEN** `mycrm_app` reads `audit_events` in workspace B, and again with no workspace set
- **THEN** it sees only B's events, then zero rows without an error

### Requirement: WSP-85 Every workspace table carries the audit trigger
Every table with a `workspace_id` column, and `workspaces`, MUST have the `audit_row_change` trigger for insert, update and delete, except tables on a reasoned exception list (`audit_events`, `sessions`).

#### Scenario: WSP-85 a tenant table without the trigger fails the coverage test
- **GIVEN** the coverage check pointed at a scratch schema with a table `widgets (id uuid, workspace_id uuid)` and no trigger
- **WHEN** it runs
- **THEN** it reports "no audit trigger: widgets", and on `public` it reports nothing

### Requirement: WSP-86 Admins read the log newest first with filters
`GET /audit` SHALL return the workspace's events newest first to admins only, filtered by actor kind, actor, table and time range, in keyset pages of at most 100.

#### Scenario: WSP-86 a member cannot read the log
- **GIVEN** a member of workspace A
- **WHEN** they call `GET /audit`
- **THEN** the response is 403

#### Scenario: WSP-86 filters and pages
- **GIVEN** 120 events in workspace A, 30 of them by actor kind `system`
- **WHEN** an admin calls `GET /audit?actorKind=system&limit=20` and then follows `nextCursor`
- **THEN** the first page has 20 `system` events newest first, the second has the other 10, and its `nextCursor` is null

#### Scenario: WSP-86 invalid parameters and store failures fail closed
- **GIVEN** an admin and a store that records its calls
- **WHEN** they call `GET /audit` with `limit=101`, then `actorKind=robot`, then a tampered `before` cursor, and separately with a store that throws
- **THEN** the first three answer 400 without calling the store, and the last answers 503 `{"error":"unavailable"}` with no events
