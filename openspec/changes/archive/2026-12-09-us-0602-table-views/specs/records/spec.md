## ADDED Requirements

### Requirement: REC-50 Saved views are private to their member
The database SHALL have a `saved_views` table with `workspace_id` and `user_id`, row-level security enabled and forced, policies for select, insert, update and delete for `mycrm_app` that require both the caller's workspace and the actor id as `user_id`, grants to `mycrm_app`, the ADR-0010 audit trigger, and a unique index on workspace, user, entity and the trimmed lower-case name.

#### Scenario: REC-50 migration creates saved_views with forced RLS, grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class` for `saved_views`, `has_table_privilege('mycrm_app', 'saved_views', <privilege>)` and the audit coverage check
- **THEN** `relrowsecurity` and `relforcerowsecurity` are true, `mycrm_app` has select, insert, update and delete, and the table is not reported as missing its audit trigger

#### Scenario: REC-50 another member, another workspace and no workspace see no views
- **GIVEN** views of member M1 and member M2 in workspace A and a view in workspace B, connected as `mycrm_app`
- **WHEN** acting as M1 in A it selects, updates M2's view, inserts a view with M2's `user_id`, and with no workspace set selects
- **THEN** M1 sees only its own views, the update changes zero rows, the insert fails with SQLSTATE `42501`, and the unset selection returns zero rows

### Requirement: REC-51 Table query with whitelisted filters
`GET /records/table/:entity` SHALL return up to 100 workspace rows of `contacts`, `companies` or `deals`, newest first with a keyset cursor, filtered by whitelisted filters (`q` all; `companyId` contacts and deals; `stageId` deals). An invalid filter or `limit` MUST answer 400 `invalid_request` and an invalid cursor 400 `invalid_cursor`, both before any query, an unknown entity 404, and an id of a deleted row 200 with no rows.

#### Scenario: REC-51 filters narrow each entity and a deleted id matches nothing
- **GIVEN** workspace A with 120 contacts (3 linked to company `Acme`, one with email `50%_off@x.test`), companies, deals in two stages, and a company since deleted
- **WHEN** a member queries contacts with `companyId`, contacts with `q=50%_off`, deals with `stageId`, deals with `q`, companies with `q`, contacts with `limit=100` then the returned cursor, and contacts with the deleted company's id
- **THEN** each result holds exactly the matching rows with `%` and `_` matched literally, the two contact pages hold 100 and 20 rows newest first without repeats and the second has `next` null, and the deleted-company query answers 200 with no rows

#### Scenario: REC-51 invalid filters, cursor and entity answer 400 and 404
- **GIVEN** a member M of workspace A and a store that records its calls
- **WHEN** M queries companies with `companyId`, contacts with `stageId`, contacts with `companyId=nope`, with `q=` (empty), with `limit=0`, with cursor `not-a-cursor`, and queries `/records/table/tasks`
- **THEN** the first five answer 400 `{"error":"invalid_request"}` and the cursor answers 400 `{"error":"invalid_cursor"}`, all with no store call, and the unknown entity answers 404

### Requirement: REC-52 Saved view CRUD for the caller
`GET`, `POST /records/views` and `PATCH`, `DELETE /records/views/:id` SHALL list (keyset, 100 per page, newest first), create, update (`name` and `filters` only) and delete the caller's saved views, every handler including `GET` running with the session member as database actor, each write audited (actor kind `person`). A duplicate name for that entity MUST answer 409; another member's or workspace's view, a missing view or a non-uuid id MUST answer 404.

#### Scenario: REC-52 a member creates, lists, updates and deletes a view
- **GIVEN** a member M of workspace A with 120 saved views, and a member N of workspace A with one saved view
- **WHEN** M posts a deals view `Open big` with a `stageId` and `q` filter, lists with `limit=100` then the returned cursor, patches its `filters` and `name`, and deletes it
- **THEN** create answers 201 with a `SavedViewView`, the two list pages (a `GET` as M through the real database) hold 100 and 21 of M's views newest first with no repeat and no view of N, patch answers 200 with the new values and an unchanged `entity`, delete answers 204, and each of the three writes produced one audit event with actor kind `person` and actor id M

#### Scenario: REC-52 duplicate names answer 409 and concurrent creates leave one view
- **GIVEN** M with a contacts view `Hot` and a contacts view `Cold`, and no deals view `Hot`
- **WHEN** M posts a contacts view `hot ` (trailing space), renames `Cold` to `HOT`, posts a deals view `Hot`, and two concurrent transactions each insert a contacts view `Warm` for M
- **THEN** the first two answer 409 and change nothing, the deals view answers 201, and exactly one `Warm` row exists

#### Scenario: REC-52 another member's view and bad ids answer 404
- **GIVEN** member M and member N of workspace A, N's view, and a view of workspace B
- **WHEN** M patches and deletes N's view, B's view and a random uuid, and patches and deletes the id `nope`
- **THEN** all eight requests answer 404 and N's and B's views are unchanged

### Requirement: REC-53 Bad input, roles and store failures fail closed
An invalid view body (`name` empty or over 80 characters after trimming, an unknown `entity`, `filters` that fail the entity's whitelist, a `user_id` or `workspace_id` key, or an `entity` change on PATCH) SHALL answer 400 without a query; a database failure SHALL answer 503; and neither MUST create or change a row or an audit event. Viewers SHALL be able to use `GET /records/table/:entity` and `GET /records/views` but MUST be refused 403 on view `POST`, `PATCH` and `DELETE`.

#### Scenario: REC-53 invalid bodies answer 400 and a store failure answers 503
- **GIVEN** a member M of workspace A and a store that records its calls and then throws
- **WHEN** M posts views with a blank `name`, with `entity` `tasks`, with a `stageId` filter on a contacts view, with a `user_id` key, patches `entity`, and then posts a valid view and queries the table while the store throws
- **THEN** the five invalid requests answer 400 with no store call, both throwing requests answer 503 `{"error":"unavailable"}`, and no view row or audit event is created

#### Scenario: REC-53 a viewer can query and list but cannot save
- **GIVEN** a viewer V and a member M of workspace A
- **WHEN** V queries contacts, lists views, posts, patches and deletes a view, and M posts a view
- **THEN** V's query and list answer 200, V's three writes answer 403 with no row changed, and M's post answers 201

### Requirement: REC-54 Views page filters, saves and applies
The web app SHALL have a `ViewsPage` at `/views`, reachable from a "Views" header link for every signed-in role, where a member picks an entity, sets the whitelisted filters and sees the matching rows with a "Load more" control; saves the current filters as a named view; and applies or deletes a saved view. Save and delete controls MUST be hidden for viewers, and an API failure MUST show an alert and keep the rows and inputs already shown.

#### Scenario: REC-54 a member filters, saves and applies a view
- **GIVEN** a signed-in member and an API double with deals, stages and one saved contacts view
- **WHEN** the member opens `/views`, chooses deals, sets a stage and `q`, saves the view as `Open big`, applies the saved contacts view, then deletes `Open big`
- **THEN** the table shows the deals matching the filters, the new view appears in the saved list, applying the contacts view switches entity, filters and rows, the deleted view disappears, and "Views" is a link in the header

#### Scenario: REC-54 viewers see no save controls and failures keep the table
- **GIVEN** a viewer and a member, and an API double whose second table query returns 400 `invalid_request` and whose view save returns 409
- **WHEN** the viewer opens `/views` and filters; then the member sends the second query and saves a duplicate name
- **THEN** the viewer sees rows but no "Save view" or "Delete" control, the 400 shows its message with the earlier rows and inputs kept, and the 409 shows a name-in-use message and keeps the name input
