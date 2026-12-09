## Purpose
The decisions capability holds each workspace's autonomy level per action class and the one admission function that decides whether an action runs, is proposed or is refused (ADR-0005).

## MODIFIED Requirements

### Requirement: DEC-06 Admins read all settings
`GET /settings/autonomy` SHALL return all eight classes with level and `source` (`default` or `set`) to every member of the workspace (admin, member and viewer); no session MUST answer 401 and a database failure 503. `PUT` stays admin-only (DEC-07).

#### Scenario: DEC-06 an admin reads defaults and changed levels
- **GIVEN** a workspace where `merge` was set to `off`
- **WHEN** an admin, a member and a viewer call GET, then a caller with no session
- **THEN** each of the three gets eight entries with `merge` off and `source: set` and the others `default`, and the caller with no session gets 401 (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

## ADDED Requirements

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
