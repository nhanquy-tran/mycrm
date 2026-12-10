## Purpose
Plans decide what a workspace may use. This capability stores one plan per workspace, holds the plan limits in one function and shows the plan and its usage.

## ADDED Requirements

### Requirement: PLN-37 GET /plan returns the plan, its limits and usage
`GET /plan` SHALL return the workspace's plan, its `entitlements` and usage for action classes, AI spend and people to members and admins.

#### Scenario: PLN-37 a member reads the plan and usage
- **GIVEN** a `free` workspace with a session as a member
- **WHEN** the member calls `GET /plan`
- **THEN** it answers 200 with `plan` `free`, the free `entitlements`, and `usage.actionClasses`, `usage.aiSpend` and `usage.people`
(test: `apps/api/src/capabilities/plans/routes.test.ts`)

### Requirement: PLN-38 Only members and admins may read it
`GET /plan` MUST answer 403 for a viewer and 401 without a session.

#### Scenario: PLN-38 viewer and anonymous are refused
- **WHEN** a viewer and a caller with no session call `GET /plan`
- **THEN** they get 403 and 401 and no usage query runs
(test: `apps/api/src/capabilities/plans/routes.test.ts`)

### Requirement: PLN-39 Action classes at do_and_tell or above are counted
`usage.actionClasses.used` SHALL count action classes whose effective level (stored, else the default) is `do_and_tell` or `do_silently`; `limit` SHALL be `maxDoAndTellClasses` and `reached` SHALL be true only when the limit is not null and `used` is at least the limit.

#### Scenario: PLN-39 stored levels and defaults are counted
- **GIVEN** `merge` stored as `do_silently`, `delete` stored as `suggest`, other classes unset
- **WHEN** usage is read for a `free` and a `pro` workspace
- **THEN** `used` equals the number of classes whose stored-or-default level is `do_and_tell` or above, free has `limit` 1 and `reached` true, pro has `limit` null and `reached` false
(test: `apps/api/src/capabilities/plans/usage.db.test.ts`)

### Requirement: PLN-40 Usage is the caller's workspace only
Usage MUST be read as the workspace; another workspace's levels and members MUST NOT be counted, and with no workspace set nothing is visible.

#### Scenario: PLN-40 another workspace is not counted
- **GIVEN** workspace B with other autonomy rows and extra members
- **WHEN** usage is read as workspace A, and the level and member queries run with no workspace set
- **THEN** A's numbers ignore B, and the no-workspace queries return no rows
(test: `apps/api/src/capabilities/plans/usage.db.test.ts`)

### Requirement: PLN-41 AI spend comes from ai-usage
`usage.aiSpend` SHALL be the value `readUsage` returns for this month: `month`, `spentUsd`, `capUsd`, `percent` and `state`.

#### Scenario: PLN-41 spend against the cap
- **GIVEN** `readUsage` returns 4.50 spent of a 20.00 cap
- **WHEN** usage is read
- **THEN** `aiSpend` holds those figures, `percent` 22 and `state` `normal`
(test: `apps/api/src/capabilities/plans/usage.test.ts`)

### Requirement: PLN-42 People are counted and unlimited
`usage.people` SHALL hold the member count of the workspace and a `limit` of null on every plan.

#### Scenario: PLN-42 members are counted
- **GIVEN** a workspace with three members
- **WHEN** usage is read on `free`, `pro` and `team`
- **THEN** `people` is `{ count: 3, limit: null }` each time
(test: `apps/api/src/capabilities/plans/usage.db.test.ts`)

### Requirement: PLN-43 A failing read answers 503 with no partial data
If the plan, levels, members or AI spend read fails, `GET /plan` MUST answer 503 `{ error: "unavailable" }` with no usage field.

#### Scenario: PLN-43 any failed read answers 503
- **GIVEN** each of the four reads rejecting in turn
- **WHEN** a member calls `GET /plan`
- **THEN** every case answers 503 `unavailable` with no `usage` and no error text
(test: `apps/api/src/capabilities/plans/routes.test.ts`)

### Requirement: PLN-44 The plan page states what the plan includes and what is used
`PlanPage` at `/settings/plan` SHALL show the plan name, what it includes in plain words (autonomy, weekly memory review, audit export; unlimited people, capture and evidence), action classes used against the limit, AI spend against the cap for the month, and the people count.

#### Scenario: PLN-44 the page shows plan and usage
- **GIVEN** `GET /plan` returns a `pro` plan with 2 classes at `do_and_tell` or above, 4.50 of 20.00 spent and 3 people
- **WHEN** the page renders
- **THEN** it shows "Pro", the included items, "2 action classes", "$4.50 of $20.00" and "3 people, no limit"
(test: `apps/web/src/PlanPage.test.tsx`)

### Requirement: PLN-45 A reached limit is a calm notice
When `reached` is true the page SHALL show a notice that the limit is reached and that the workspace owner can be contacted to change the plan; it MUST NOT show an upgrade, buy or checkout button or link.

#### Scenario: PLN-45 reached limit has no upgrade button
- **GIVEN** `actionClasses.reached` is true
- **WHEN** the page renders
- **THEN** a notice names the limit and says to contact the workspace owner, and no button or link named upgrade, buy or checkout exists
(test: `apps/web/src/PlanPage.test.tsx`)

### Requirement: PLN-46 The page handles failure and refusal
A failed load SHALL show an alert with a Retry button that reloads; a 403 SHALL show "Only members can see the plan." and no usage.

#### Scenario: PLN-46 error shows retry and 403 shows a refusal
- **GIVEN** the API first answers 503, then 200
- **WHEN** the page renders and Retry is pressed, and separately the API answers 403
- **THEN** the alert and Retry show, then the usage appears after Retry; the 403 case shows the refusal text only
(test: `apps/web/src/PlanPage.test.tsx`)

### Requirement: PLN-47 The page is reached from the navigation
`WorkspaceHeader` SHALL link to `/settings/plan` for members and admins and not for viewers, and `Root` MUST render `PlanPage` at that path.

#### Scenario: PLN-47 the Plan link shows for members and admins only
- **WHEN** the header renders for an admin, a member and a viewer, and `Root` renders `/settings/plan`
- **THEN** admin and member see a "Plan" link to `/settings/plan`, the viewer does not, and the path shows the plan page
(test: `apps/web/src/WorkspaceHeader.test.tsx`)

### Requirement: PLN-48 The page client reads only GET /plan
`createPlanApi` SHALL call `GET /api/plan` with credentials, return `ok` only for a body of the `PlanUsageView` shape, `forbidden` for 403 and `error` for anything else.

#### Scenario: PLN-48 the client maps answers
- **WHEN** the client gets a valid body, 403, 503, a malformed body and a network failure
- **THEN** it returns `ok`, `forbidden`, `error`, `error` and `error`, and sends no method other than GET
(test: `apps/web/src/planApi.test.ts`)
