# records Specification

## Purpose
Records are the CRM's core data: companies and their contacts, owned by a workspace, isolated by row-level security, and audited on every write. This capability delivers the two tables and their CRUD API; deals, tasks and notes follow in later changes.

## Requirements

### Requirement: REC-01 Contact and company tables with forced RLS and audit
The database SHALL have `companies` and `contacts` tables, each with a `workspace_id` tenant column, row-level security enabled and forced, a policy for select, insert, update and delete for the app role `mycrm_app`, grants to `mycrm_app`, and the ADR-0010 `audit_row_change` trigger.

#### Scenario: REC-01 migration creates both tables with forced RLS, grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class` for `companies` and `contacts`, `has_table_privilege('mycrm_app', <table>, <privilege>)`, and the audit coverage check
- **THEN** each table has `relrowsecurity` and `relforcerowsecurity` true, `mycrm_app` has select, insert, update and delete on each, and neither table is reported as missing its audit trigger

### Requirement: REC-02 Company names are unique per workspace
A workspace SHALL have at most one company per name, compared case-insensitively, enforced by a unique index in the database.

#### Scenario: REC-02 two concurrent inserts of the same company name leave one row
- **GIVEN** workspace A with no company named `Acme`
- **WHEN** two concurrent transactions each insert a company named `Acme` (one written `acme`) in workspace A
- **THEN** exactly one commits, the other fails with a unique violation, and one `acme` row exists in A

### Requirement: REC-03 Contact CRUD through the API
`POST /records/contacts`, `GET /records/contacts/:id`, `PATCH /records/contacts/:id` and `DELETE /records/contacts/:id` SHALL create, read, update and delete a contact in the caller's workspace, and every write SHALL record an audit event with actor kind `person` and the caller's user id. A `companyId` that names a company missing from the caller's workspace MUST answer 400 `company_not_found` and create or change no row.

#### Scenario: REC-03 a member creates, reads, updates and deletes a contact
- **GIVEN** a member M of workspace A
- **WHEN** M posts a contact with `first_name` and an optional `companyId`, gets it by id, patches `last_name`, and deletes it
- **THEN** create answers 201 with the contact, get answers 200 with it, patch answers 200 with the updated contact, delete answers 204, and each of the three writes produced one audit event with actor kind `person` and actor id M

#### Scenario: REC-03 get, update and delete of a missing contact answer 404
- **GIVEN** a member M of workspace A and a contact owned by workspace B
- **WHEN** M gets, patches and deletes a random uuid, gets and patches the non-uuid id `nope`, and deletes B's contact id
- **THEN** all six requests answer 404 and B's contact is unchanged

#### Scenario: REC-03 a contact linked to another workspace's company answers 400
- **GIVEN** a member M of workspace A, a contact C of A, and a company owned by workspace B
- **WHEN** M posts a contact with B's company id as `companyId`, and patches C with the same `companyId`
- **THEN** both answer 400 `{"error":"company_not_found"}`, no contact is created, C keeps its `companyId`, and no new contact audit event exists

### Requirement: REC-04 Company CRUD through the API
`POST /records/companies`, `GET /records/companies/:id`, `PATCH /records/companies/:id` and `DELETE /records/companies/:id` SHALL create, read, update and delete a company in the caller's workspace; creating or renaming a company onto a name already used in the workspace MUST answer 409 and change no row.

#### Scenario: REC-04 a member creates, reads, updates and deletes a company
- **GIVEN** a member M of workspace A
- **WHEN** M posts a company named `Acme`, gets it, patches its `domain`, posts a second company named `acme`, posts a company `Beta` and patches its name to `ACME`, and deletes the first
- **THEN** create answers 201, get answers 200, patch answers 200 with the domain, the duplicate post answers 409 with no new row, the rename answers 409 and `Beta` keeps its name, and delete answers 204

### Requirement: REC-05 Deleting a company keeps its contacts
Deleting a company SHALL set `company_id` to null on each of its contacts and MUST NOT delete any contact.

#### Scenario: REC-05 deleting a company clears the link and keeps the contact
- **GIVEN** a company `Acme` in workspace A and a contact of A linked to it
- **WHEN** the company is deleted
- **THEN** the contact still exists with `company_id` null, and the audit log has an update event for that contact

### Requirement: REC-06 Records are isolated per workspace
Rows in `companies` and `contacts` SHALL be visible and writable only within their workspace under row-level security; `workspace_id` MUST come from the request context, not the body, and a contact's `company_id` MUST reference a company in the same workspace.

#### Scenario: REC-06 another workspace and no workspace see nothing
- **GIVEN** companies and contacts in workspaces A and B, connected as the app role `mycrm_app`
- **WHEN** acting as A it selects each table, updates a row of B, inserts a row with B's `workspace_id`, inserts a contact referencing B's company, and with no workspace set selects each table
- **THEN** A sees only its rows, the update changes zero rows, the B-workspace insert fails with SQLSTATE `42501`, the cross-workspace company link fails, and the unset selections return zero rows

### Requirement: REC-07 Viewers read only and members write
The record routes SHALL use the default role rules: `GET` admits viewers and members; `POST`, `PATCH` and `DELETE` admit members and refuse viewers with 403.

#### Scenario: REC-07 a viewer can list but cannot write
- **GIVEN** a viewer V and a member M of workspace A
- **WHEN** V lists contacts and posts a contact, and M posts a contact
- **THEN** V's list answers 200, V's post answers 403 with no row, and M's post answers 201

### Requirement: REC-08 Invalid input and store failures fail closed
An invalid request body SHALL answer 400 without a query; a database failure SHALL answer 503, and neither MUST create a row or an audit event.

#### Scenario: REC-08 bad input and a store failure answer 400 and 503
- **GIVEN** a member M of workspace A and a store that records its calls and then throws
- **WHEN** M posts a contact with `first_name` 42, and posts a valid contact when the store throws
- **THEN** the first answers 400 with no row, the second answers 503 with no row, and the audit log has no new contact event

### Requirement: REC-09 Lists are bounded and newest first
`GET /records/contacts` and `GET /records/companies` SHALL return at most 100 rows per page, newest first, with a keyset cursor for the next page; `GET /records/contacts` SHALL accept an optional `companyId` filter, and a malformed cursor or `companyId` MUST answer 400.

#### Scenario: REC-09 lists page at the limit without repeats
- **GIVEN** 120 contacts in workspace A
- **WHEN** a member lists `limit=100`, then the next page with the returned cursor, then lists with `companyId` set to a company linked to 3 of the contacts, then with `companyId=nope`
- **THEN** the first page has 100 contacts newest first, the second has the remaining 20 with `next` null, no contact repeats, the filtered list has exactly those 3 contacts, and `companyId=nope` answers 400

#### Scenario: REC-09 a deleted cursor row does not end the list and a bad cursor answers 400
- **GIVEN** 120 contacts in workspace A and the cursor from a first page of `limit=100`
- **WHEN** the last contact of that page is deleted, the member lists the next page with the cursor, and lists with cursor `not-a-cursor`
- **THEN** the next page still has the remaining 20 contacts, and the bad cursor answers 400 with no rows
