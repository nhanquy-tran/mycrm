# decisions Specification

## Purpose
The decisions capability holds each workspace's autonomy level per action class and the one admission function that decides whether an action runs, is proposed or is refused (ADR-0005).

## Requirements

### Requirement: DEC-01 A class without a stored level uses the ADR-0005 default
`admit` and `GET /settings/autonomy` SHALL use these defaults for an agent when a workspace has no row for the class: `read` do_silently; `internal_write` and `record_create` do_and_tell; `merge`, `stage_move` and `external_send` suggest; `delete` and `settings` off.

#### Scenario: DEC-01 a new workspace gets the default levels
- **GIVEN** a workspace with no `autonomy_settings` rows
- **WHEN** `admit` runs for an agent once per action class
- **THEN** the levels are the defaults above and each answer carries that level (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

### Requirement: DEC-02 Admission maps the level to run, propose or refuse
`admit(client, { workspaceId, actor, actionClass })` SHALL return `propose` for `suggest`, `run` with `notify: true` for `do_and_tell`, `run` with `notify: false` for `do_silently`, and `refuse` for `off`, reading the stored level on every call.

#### Scenario: DEC-02 each level gives its decision and a change applies at once
- **GIVEN** an agent and class `merge` set to each of the four levels in turn
- **WHEN** `admit` runs after each change
- **THEN** the answers are propose, run with notify, run without notify and refuse (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

### Requirement: DEC-03 External sends never exceed suggest on the free plan
`external_send` SHALL never be admitted above `suggest`: the database MUST reject a stored `do_and_tell` or `do_silently` for it, and `admit` MUST answer propose for any actor, person included, when it reads a higher level.

#### Scenario: DEC-03 the database rejects a higher external send level
- **GIVEN** a workspace
- **WHEN** a row for `external_send` with level `do_silently` is inserted as the app role
- **THEN** the insert fails with a check violation and no row exists (test: `apps/api/src/capabilities/decisions/decisions.db.test.ts`)

#### Scenario: DEC-03 admit lowers a higher level and treats a person the same
- **GIVEN** a stub store that returns `do_silently` for `external_send`, and an admin person
- **WHEN** `admit` runs for the agent and for the admin
- **THEN** both answers are propose (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

### Requirement: DEC-04 Admission checks the role of a person
For a person actor `admit` SHALL read the role from `workspace_members` in the same statement and under the same tenant setting as the stored level, never from a passed or cached role, and refuse a non-member with `not_a_member`, a viewer for every class but `read` with `role`, and a member for `delete` and `settings` with `role`; an allowed person gets `run`.

#### Scenario: DEC-04 roles limit what a person may do
- **GIVEN** an admin, a member, a viewer and a user outside the workspace
- **WHEN** `admit` runs for `read`, `merge` and `delete`
- **THEN** the viewer is refused `merge` and `delete`, the member is refused `delete`, the admin runs all three and the outsider is refused all (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

### Requirement: DEC-05 Admission fails closed
`admit` SHALL return `refuse` with reason `unknown_class` for an unknown class, `unavailable` when a database read fails, and `workspace_mismatch` when the transaction's `app.workspace_id` is unset or differs from `workspaceId`; it MUST read that setting in the same statement as the role and level, MUST NOT fall back to the defaults for a missing tenant, and MUST NOT throw or return `run` in any of these cases.

#### Scenario: DEC-05 a failing read or an unknown class refuses
- **GIVEN** a client whose query throws, and a class name `shred`
- **WHEN** `admit` runs for an agent with each
- **THEN** both answers are refuse with `unavailable` and `unknown_class`, with no exception (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

#### Scenario: DEC-05 a missing or different tenant refuses instead of using defaults
- **GIVEN** workspaces A and B, with `internal_write` set to `off` in A
- **WHEN** `admit` runs for an agent, `workspaceId` A and `internal_write` on a real app-role transaction with no tenant set, then with tenant B, then with tenant A
- **THEN** the first two answers are refuse `workspace_mismatch` (not the `do_and_tell` default) and the third is refuse with level `off` (test: `apps/api/src/capabilities/decisions/decisions.db.test.ts`)

### Requirement: DEC-06 Admins read all settings
`GET /settings/autonomy` SHALL return all eight classes with level and `source` (`default` or `set`) to every member of the workspace (admin, member and viewer); no session MUST answer 401 and a database failure 503. `PUT` stays admin-only (DEC-07).

#### Scenario: DEC-06 an admin reads defaults and changed levels
- **GIVEN** a workspace where `merge` was set to `off`
- **WHEN** an admin, a member and a viewer call GET, then a caller with no session
- **THEN** each of the three gets eight entries with `merge` off and `source: set` and the others `default`, and the caller with no session gets 401 (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

### Requirement: DEC-07 Admins change a level, audited and idempotent
`PUT /settings/autonomy` SHALL upsert one level for `{ actionClass, level }` by `(workspace_id, action_class)` for admins only, record `updated_by` and an audit event with the person as actor, and leave one row after repeated or concurrent calls; a member MUST get 403 with the row unchanged and a database failure 503.

#### Scenario: DEC-07 a PUT is stored, audited and repeatable
- **GIVEN** an admin
- **WHEN** the admin sends the same PUT for `merge` twice and two concurrent PUTs for `merge` with different levels
- **THEN** one row exists with the last level, `updated_by` is the admin and the audit log holds events for table `autonomy_settings` with `row_id` `merge`, the workspace's id and actor kind `person` with the admin's id (test: `apps/api/src/capabilities/decisions/decisions.db.test.ts`)

#### Scenario: DEC-07 a member cannot change a level
- **GIVEN** a member session
- **WHEN** the member sends PUT for `merge` `off`
- **THEN** the answer is 403 and no row exists (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

### Requirement: DEC-08 Invalid changes are refused with 400
`PUT /settings/autonomy` MUST answer 400 `invalid_request` for a malformed body, a missing or non-string field, an unknown class or an unknown level, and 400 `exceeds_plan` for `external_send` above `suggest`, without writing a row.

#### Scenario: DEC-08 bad bodies and a higher external send level write nothing
- **GIVEN** an admin
- **WHEN** the admin sends `{}`, `{ "actionClass": "merge", "level": 3 }`, `{ "actionClass": "shred", "level": "off" }` and `{ "actionClass": "external_send", "level": "do_and_tell" }`
- **THEN** the first three answer 400 `invalid_request`, the last 400 `exceeds_plan`, and no row exists (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

### Requirement: DEC-09 Settings are isolated per workspace
Rows of `autonomy_settings` SHALL be visible and writable only inside their own workspace; with no workspace set a query MUST see nothing.

#### Scenario: DEC-09 another workspace and no tenant see nothing
- **GIVEN** workspaces A and B, with a row in A
- **WHEN** a query runs as B, with no workspace set, and as B inserting a row with A's id
- **THEN** B sees no rows, the unset query sees none and the insert fails with `42501` (test: `apps/api/src/capabilities/decisions/decisions.db.test.ts`)

### Requirement: DEC-10 The web client reads and changes autonomy settings
The web autonomy client SHALL call `GET /api/settings/autonomy` and `PUT /api/settings/autonomy` with `{ actionClass, level }`, answer ok only for a 200 with a well-formed body, and MUST map 400 `exceeds_plan` to `exceeds_plan`, 403 to `forbidden` and every other status, bad body or network error to a failure, never throwing.

#### Scenario: DEC-10 the client maps answers and fails safe
- **GIVEN** a stub fetch answering in turn 200 with eight settings, 503, a 200 without `settings`, a network error, then for PUT 200, 400 `exceeds_plan`, 403 and 503
- **WHEN** the client lists the settings four times and sends four updates for `merge`
- **THEN** the lists answer ok then three failures, the PUT body is `{ "actionClass": "merge", "level": ... }`, and the updates answer ok, `exceeds_plan`, `forbidden` and failure without an exception (test: `apps/web/src/api.test.ts`)

### Requirement: DEC-11 The page shows every action class with its four levels
`/settings/autonomy` SHALL show one row per class returned by the API, in that order, each with the levels Suggest, Do and tell me, Do silently and Off, the current level selected and "Default" on a row whose `source` is `default`.

#### Scenario: DEC-11 an admin sees eight rows with the current levels
- **GIVEN** an admin and an API answering the eight classes with `merge` set to `off` and the rest on their defaults
- **WHEN** the page loads
- **THEN** it shows eight radio groups in API order, Merge has Off selected without "Default", Read has Do silently selected with "Default", and each group has the four levels (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-12 An admin changes a level with one PUT
When an admin selects a level the page SHALL send one PUT for that class, disable that row's controls until it answers, and on success show the returned level and "Saved" in that row.

#### Scenario: DEC-12 a change is sent once and shown as saved
- **GIVEN** an admin on the page and a PUT that resolves only when the test releases it
- **WHEN** the admin selects Off for Merge and clicks Suggest on the same row before the answer
- **THEN** exactly one PUT is sent with `merge` and `off`, the Merge radios are disabled while it is in flight, and after a 200 the row shows Off selected and "Saved" (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-13 A failed change reverts and explains
When a PUT fails the page MUST put the row back to its last saved level and show in that row "External sends need approval on the free plan." for `exceeds_plan`, "Only admins can change autonomy levels." for 403 and "Couldn't save. Please try again." for any other failure.

#### Scenario: DEC-13 server, plan and role failures revert the row
- **GIVEN** an admin on the page with Merge at Suggest and an update that answers failure, then `forbidden`
- **WHEN** the admin selects Off for Merge twice
- **THEN** after each answer Merge shows Suggest selected, no "Saved", and the matching message in an alert in the Merge row (test: `apps/web/src/AutonomyPage.test.tsx`)

#### Scenario: DEC-13 an exceeds-plan answer explains the free-plan cap
- **GIVEN** an admin on the page with External send at Suggest and an update that answers `exceeds_plan`
- **WHEN** the admin selects Off for External send
- **THEN** External send shows Suggest selected and the alert says "External sends need approval on the free plan." (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-14 External send above suggest is locked
For `external_send` the page MUST show Do and tell me and Do silently disabled and labelled "Locked on the free plan" for every role, and MUST NOT send a PUT with those levels.

#### Scenario: DEC-14 the higher external send levels are locked for an admin
- **GIVEN** an admin on the page
- **WHEN** the admin clicks Do silently and Do and tell me in the External send row
- **THEN** both radios are disabled, "Locked on the free plan" is shown in that row, Suggest stays selected and no PUT is sent (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-15 Members and viewers see the settings read-only
For a member or viewer the page SHALL show every row and its current level with all radios disabled and the note "Only admins can change autonomy levels.", and MUST NOT send a PUT.

#### Scenario: DEC-15 a member and a viewer cannot change a level
- **GIVEN** a member, then a viewer, and an API answering the eight classes
- **WHEN** each opens the page and clicks Off for Merge
- **THEN** each sees eight rows with the current levels, every radio disabled, the note, and no PUT is sent (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-16 A failed load shows no controls
When the settings cannot be loaded the page MUST show "We can't load autonomy settings right now." with a Retry button and no radios, never default levels, and Retry SHALL load again.

#### Scenario: DEC-16 a failed load offers retry and then shows the rows
- **GIVEN** an admin and a list that fails once and then answers the eight classes
- **WHEN** the page loads and the admin clicks Retry
- **THEN** first the message and Retry show with no radios, then the eight rows show (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-17 The page is reachable from the header
The app SHALL render the autonomy page at `/settings/autonomy` inside the signed-in shell, and the workspace header SHALL show an "Autonomy" link to it for admins, members and viewers.

#### Scenario: DEC-17 the route renders the autonomy page
- **GIVEN** a signed-in member at `/settings/autonomy`
- **WHEN** the app renders
- **THEN** the header and the autonomy page heading show, and the page is read-only (test: `apps/web/src/Root.test.tsx`)

#### Scenario: DEC-17 every role sees the Autonomy link
- **GIVEN** the header for an admin, a member and a viewer
- **WHEN** each renders
- **THEN** each shows a link "Autonomy" to `/settings/autonomy` (test: `apps/web/src/WorkspaceHeader.test.tsx`)
