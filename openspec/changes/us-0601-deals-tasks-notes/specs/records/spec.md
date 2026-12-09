## Purpose

Records are the CRM's core data: companies and their contacts, deals with pipeline stages, tasks and notes, owned by a workspace, isolated by row-level security and audited on every write. This capability delivers the record tables and their CRUD API; pipeline views, filters and the timeline follow in later changes.

## ADDED Requirements

### Requirement: REC-20 Pipeline tables with forced RLS and audit
The database SHALL have `pipeline_stages`, `deals`, `tasks` and `notes` tables, each with a `workspace_id` tenant column, row-level security enabled and forced, a select, insert, update and delete policy for the app role `mycrm_app`, grants to `mycrm_app`, and the ADR-0010 `audit_row_change` trigger. The migration SHALL add the unique key `contacts_id_workspace_key` on `contacts (id, workspace_id)` that the same-workspace contact links reference.

#### Scenario: REC-20 migration creates the four tables with forced RLS, grants, the audit trigger and the contacts key
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class` for `pipeline_stages`, `deals`, `tasks` and `notes`, `has_table_privilege('mycrm_app', <table>, <privilege>)`, the audit coverage check and `pg_constraint` for `contacts_id_workspace_key`
- **THEN** each table has `relrowsecurity` and `relforcerowsecurity` true, `mycrm_app` has select, insert, update and delete on each, no table is reported missing its audit trigger, and `contacts_id_workspace_key` is a unique constraint on `contacts (id, workspace_id)`

### Requirement: REC-21 Pipeline stages are unique per workspace and managed through the API
A workspace SHALL have at most one pipeline stage per name, compared case-insensitively, enforced by a unique index. `POST /records/pipeline-stages` and `GET/PATCH/DELETE /records/pipeline-stages/:id` SHALL create, read, update and delete a stage in the caller's workspace; creating or renaming a stage onto a name already used in the workspace MUST answer 409 and change no row. Deleting a stage SHALL set `stage_id` to null on its deals and MUST NOT delete any deal.

#### Scenario: REC-21 two concurrent inserts of the same stage name leave one row
- **GIVEN** workspace A with no stage named `Qualified`
- **WHEN** two concurrent transactions each insert a stage named `Qualified` (one written `qualified`) in workspace A
- **THEN** exactly one commits, the other fails with a unique violation, and one `qualified` row exists in A

#### Scenario: REC-21 a member creates, renames and deletes a stage, and the duplicate answers 409
- **GIVEN** a member M of workspace A, a stage `New` and a deal of A in that stage
- **WHEN** M posts a stage `Qualified`, patches it to `NEW`, deletes `New`, and posts another stage `qualified`
- **THEN** create answers 201, the rename answers 409 and the stage keeps `Qualified`, delete answers 204 with the deal still existing and `stage_id` null, and the last post answers 409 with no new row

### Requirement: REC-22 Deal CRUD through the API
`POST /records/deals`, `GET /records/deals/:id`, `PATCH /records/deals/:id` and `DELETE /records/deals/:id` SHALL create, read, update and delete a deal in the caller's workspace, and every write SHALL record an audit event with actor kind `person` and the caller's user id. A `stageId`, `companyId` or `contactId` that names a row missing from the caller's workspace MUST answer 400 `link_not_found` and create or change no row.

#### Scenario: REC-22 a member creates, reads, updates and deletes a deal, and a foreign link answers 400
- **GIVEN** a member M of workspace A, a stage and a company of A, and a contact owned by workspace B
- **WHEN** M posts a deal `Expansion` with the stage and company, gets it, patches its amount, posts a deal with B's contact as `contactId`, and deletes the first deal
- **THEN** create answers 201, get answers 200, patch answers 200 with the updated amount, the B-link post answers 400 `{"error":"link_not_found"}` with no row, delete answers 204, and each of the three writes on the first deal produced one audit event with actor kind `person` and actor id M

### Requirement: REC-23 Task CRUD with exactly one record link
`POST /records/tasks` and `GET/PATCH/DELETE /records/tasks/:id` SHALL create, read, update and delete a task in the caller's workspace. A create MUST name exactly one of `dealId`, `contactId` or `companyId` as a non-null uuid. A patch without those keys SHALL keep the link; a patch with any of them MUST name exactly one non-null uuid and SHALL move the link, clearing the others. Any other link body MUST answer 400 before any query; a link outside the workspace MUST answer 400 `link_not_found`.

#### Scenario: REC-23 a member creates and completes a task, and bad links answer 400
- **GIVEN** a member M of workspace A, a deal and a contact of A, and a contact of workspace B
- **WHEN** M posts a task `Call back` with the deal's id, posts a task with no link, posts a task with both `dealId` and `contactId`, patches the first task's `completedAt` only, patches it with `contactId` set to A's contact, patches it with `dealId` and `contactId` both set, and posts a task with B's contact id
- **THEN** the first create answers 201, the no-link and both-link posts answer 400 with no row, the `completedAt` patch answers 200 with `completedAt` set and the deal link unchanged, the move patch answers 200 with `contactId` set and `dealId` null, the two-link patch answers 400 and the task is unchanged, the B-link post answers 400 `{"error":"link_not_found"}` with no row, and each successful write produced one audit event with actor M

### Requirement: REC-24 Note CRUD through the API
`POST /records/notes`, `GET /records/notes/:id`, `PATCH /records/notes/:id` and `DELETE /records/notes/:id` SHALL create, read, update and delete a note in the caller's workspace, with the same link rule as tasks (REC-23): exactly one link on create, links unchanged by a patch without link keys, and a patch with one link moving it; a link outside the workspace MUST answer 400 `link_not_found`.

#### Scenario: REC-24 a member writes a note on a company and edits it
- **GIVEN** a member M of workspace A and a company of A
- **WHEN** M posts a note `Met the founder` linked to the company, gets it, patches its body, patches it with `contactId` set to a contact of A, and deletes it
- **THEN** create answers 201 with the note, get answers 200, the body patch answers 200 with the new body and the company link unchanged, the move patch answers 200 with `contactId` set and `companyId` null, delete answers 204, and the audit log has four note events with actor M

### Requirement: REC-25 Pipeline tables are isolated per workspace
Rows in `pipeline_stages`, `deals`, `tasks` and `notes` SHALL be visible and writable only within their workspace under row-level security; `workspace_id` MUST come from the request context, not the body, and a record link MUST reference a row in the same workspace.

#### Scenario: REC-25 another workspace and no workspace see nothing
- **GIVEN** stages, deals, tasks and notes in workspaces A and B, connected as the app role `mycrm_app`
- **WHEN** acting as A it selects each table, updates a row of B, inserts a row with B's `workspace_id`, inserts a task referencing B's deal, and with no workspace set selects each table
- **THEN** A sees only its rows, the update changes zero rows, the B-workspace insert fails with SQLSTATE `42501`, the cross-workspace link fails, and the unset selections return zero rows

### Requirement: REC-26 Deleting a record deletes its tasks and notes and audits each delete
Deleting a deal, contact or company SHALL delete each task and note linked to it in the same transaction, and MUST record an audit event for the record and for every deleted task and note. Deleting a contact or company SHALL set `contact_id` or `company_id` to null on its deals, record an update event for each such deal, and MUST NOT delete any deal.

#### Scenario: REC-26 deleting a deal removes its task and note and records each delete
- **GIVEN** a deal in workspace A with one task and one note linked to it
- **WHEN** a member deletes the deal
- **THEN** the deal, its task and its note are gone, and the audit log has a delete event for the deal, one for the task and one for the note

#### Scenario: REC-26 deleting a contact or a company removes its tasks and notes and keeps its deals
- **GIVEN** in workspace A a contact C and a company K, each with one linked task and one linked note, and a deal D linked to both C and K, connected as the app role `mycrm_app`
- **WHEN** a member deletes C, then deletes K
- **THEN** the four tasks and notes are gone, D still exists with `contact_id` and `company_id` null, and the audit log has a delete event for C, K and each of the four tasks and notes, and an update event for D after each delete

### Requirement: REC-27 Viewers read only and members write
The pipeline, deal, task and note routes SHALL use the default role rules: `GET` admits viewers and members; `POST`, `PATCH` and `DELETE` admit members and refuse viewers with 403.

#### Scenario: REC-27 a viewer can list but cannot write
- **GIVEN** a viewer V and a member M of workspace A
- **WHEN** V lists deals and posts a deal, and M posts a deal
- **THEN** V's list answers 200, V's post answers 403 with no row, and M's post answers 201

### Requirement: REC-28 Invalid input and store failures fail closed
An invalid request body SHALL answer 400 without a query; a database failure SHALL answer 503, and neither MUST create a row or an audit event.

#### Scenario: REC-28 bad input and a store failure answer 400 and 503
- **GIVEN** a member M of workspace A and a store that records its calls and then throws
- **WHEN** M posts a deal with `name` 42, and posts a valid deal when the store throws
- **THEN** the first answers 400 with no row, the second answers 503 with no row, and the audit log has no new deal event

### Requirement: REC-29 Lists are bounded and paged by a keyset cursor
`GET /records/deals`, `GET /records/tasks` and `GET /records/notes` SHALL return at most 100 rows per page, newest first by `(created_at, id)`; `GET /records/pipeline-stages` SHALL return at most 100 rows per page in pipeline order by `(position, name, id)`. Each list SHALL return a keyset cursor for the next page, and a malformed cursor or `limit` MUST answer 400.

#### Scenario: REC-29 a deal list pages at the limit without repeats
- **GIVEN** 120 deals in workspace A
- **WHEN** a member lists deals with `limit=100`, then the next page with the returned cursor, then with cursor `not-a-cursor`
- **THEN** the first page has 100 deals newest first, the second has the remaining 20 with `next` null, no deal repeats, and the bad cursor answers 400 with no rows
