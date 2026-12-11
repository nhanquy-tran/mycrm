# plans Specification

## Purpose
Plans decide what a workspace may use. This capability stores one plan per workspace and holds every plan limit in a single pure function.

## Requirements

### Requirement: PLN-01 Entitlements are one pure function
`entitlements(plan)` SHALL be the only place plan limits are defined. Free MUST allow at most one action class raised above its default to `do_and_tell`, no `do_silently` set by the workspace, no weekly memory review and no audit export; Pro MUST allow every autonomy level and the weekly memory review but no audit export; Team MUST be Pro plus audit export. People, capture and evidence are unlimited on every plan.

#### Scenario: PLN-01 free limits
- **GIVEN** the plan `free`
- **WHEN** `entitlements("free")` is called
- **THEN** it returns `maxDoAndTellClasses` 1, `allowDoSilently` false, `weeklyMemoryReview` false, `auditExport` false
(test: `apps/api/src/capabilities/plans/entitlements.test.ts`)

#### Scenario: PLN-02 pro limits
- **WHEN** `entitlements("pro")` is called
- **THEN** it returns `maxDoAndTellClasses` null, `allowDoSilently` true, `weeklyMemoryReview` true, `auditExport` false
(test: `apps/api/src/capabilities/plans/entitlements.test.ts`)

#### Scenario: PLN-03 team limits
- **WHEN** `entitlements("team")` is called
- **THEN** it returns everything Pro returns, with `auditExport` true
(test: `apps/api/src/capabilities/plans/entitlements.test.ts`)

### Requirement: PLN-04 Unknown plans fail closed to free
`parsePlan` SHALL return `free` for any value that is not exactly `free`, `pro` or `team`.

#### Scenario: PLN-04 unknown values become free
- **WHEN** `parsePlan` gets `"gold"`, `"PRO"`, `""`, `null`, `undefined` and `42`
- **THEN** each returns `free`, and `parsePlan("team")` returns `team`
(test: `apps/api/src/capabilities/plans/entitlements.test.ts`)

### Requirement: PLN-05 Each workspace has a plan
`workspaces.plan` SHALL hold `free`, `pro` or `team`, default `free`; the database MUST reject any other value. `getWorkspacePlan` SHALL return the plan of the current workspace only.

#### Scenario: PLN-05 new workspaces are free and bad values are rejected
- **GIVEN** a workspace inserted without a plan
- **WHEN** its plan is read, and an update to `'gold'` is tried as the owner role
- **THEN** the plan is `free` and the update fails with a check violation
(test: `apps/api/src/capabilities/plans/plan.db.test.ts`)

#### Scenario: PLN-06 a workspace reads only its own plan
- **GIVEN** workspace A on `pro` and workspace B on `team`
- **WHEN** `getWorkspacePlan` runs as A, and again with no workspace set
- **THEN** A gets `pro`, B's row is never visible, and with no workspace set the query sees no row
(test: `apps/api/src/capabilities/plans/plan.db.test.ts`)

### Requirement: PLN-07 Only the operator command changes a plan
The application role (`mycrm_app`) MUST NOT be able to update `workspaces.plan`; no HTTP route SHALL change it.

#### Scenario: PLN-07 the app role cannot change the plan
- **GIVEN** a session as a workspace admin through `withWorkspace`
- **WHEN** it runs `update workspaces set plan = 'team'`
- **THEN** the database refuses with 42501 and the plan is unchanged
(test: `apps/api/src/capabilities/plans/plan.db.test.ts`)

### Requirement: PLN-08 A plan change is applied once and audited
`setPlan` (in the workspaces capability, which owns the table) SHALL update the plan only `where plan is distinct from` the new plan, and the change MUST appear in the audit log (ADR-0010) as a `system` update on `workspaces` whose changed columns include `plan`.

#### Scenario: PLN-08 changing the plan writes one audit event
- **GIVEN** a `free` workspace
- **WHEN** `setPlan` sets `pro`
- **THEN** the plan is `pro` and one audit event exists with actor kind `system`, operation `update`, table `workspaces` and `plan` in its changed columns
(test: `apps/api/src/capabilities/workspaces/set-plan.db.test.ts`)

#### Scenario: PLN-09 setting the same plan writes nothing
- **GIVEN** a `pro` workspace
- **WHEN** `setPlan` sets `pro` twice
- **THEN** both calls succeed as no-ops and no audit event is added
(test: `apps/api/src/capabilities/workspaces/set-plan.db.test.ts`)

### Requirement: PLN-10 The operator command checks its input
`npm run plan:set -- <workspace> <plan>` SHALL exit 1 without touching the database for a missing argument, a non-uuid workspace or a plan other than `free`, `pro`, `team`, and SHALL exit 1 for an unknown workspace.

#### Scenario: PLN-10 bad arguments are refused before any query
- **GIVEN** a pool whose query records every call
- **WHEN** the command runs with no arguments, with `not-a-uuid pro`, and with `<uuid> gold`
- **THEN** each prints usage, exits 1 and runs no query
(test: `apps/api/src/capabilities/plans/cli.test.ts`)

#### Scenario: PLN-11 an unknown workspace changes nothing
- **GIVEN** a uuid that matches no workspace
- **WHEN** the command runs with plan `pro`
- **THEN** it prints "workspace not found", exits 1 and no audit event is written
(test: `apps/api/src/capabilities/plans/cli.db.test.ts`)

### Requirement: PLN-12 A database failure leaves the plan unchanged
When the update fails, the command MUST exit 1 with a generic message and the plan MUST stay as it was.

#### Scenario: PLN-12 database failure exits 1
- **GIVEN** a pool whose query rejects
- **WHEN** the command runs with a valid workspace and plan
- **THEN** it exits 1, prints no connection string or SQL, and does not report success
(test: `apps/api/src/capabilities/plans/cli.test.ts`)

### Requirement: PLN-20 A downgrade lowers stored levels in the same transaction
`npm run plan:set` SHALL, when it changes a workspace to a plan that does not allow `do_silently`, run `setPlan` and `lowerStoredLevels` in one transaction, and the audit log MUST hold one `system` update on `autonomy_settings` per lowered level; an upgrade or an unchanged plan MUST lower nothing.

#### Scenario: PLN-20 pro to free lowers and audits each change
- **GIVEN** a pro workspace with `merge` and `stage_move` at `do_silently` and `read` at `suggest`
- **WHEN** the command sets `free`, then sets `free` again, then sets `pro`
- **THEN** the plan after the first run is `free`, `merge` and `stage_move` are `do_and_tell`, `read` is unchanged, the audit log has exactly two `autonomy_settings` update events with actor kind `system`, and the second and third runs add none and change no level (test: `apps/api/src/capabilities/plans/cli.db.test.ts`)

#### Scenario: PLN-21 a failure while lowering rolls back the plan
- **GIVEN** a pro workspace with `merge` at `do_silently` and a lowering step that fails
- **WHEN** the command sets `free`
- **THEN** it exits 1 with a generic message, the plan is still `pro`, `merge` is still `do_silently` and no audit event was added (test: `apps/api/src/capabilities/plans/cli.db.test.ts`)

### Requirement: PLN-33 The plan can be read inside the caller's workspace session
`plans/index.ts` SHALL export `getWorkspacePlanWith(client)`, which reads the plan through the caller's workspace-scoped `PoolClient` and maps it through `parsePlan`; `getWorkspacePlan` MUST call it, so the plan goes through `parsePlan` in one place, and it MUST throw when the read fails.

#### Scenario: PLN-33 the client form reads inside the caller's transaction
- **GIVEN** a Pro workspace A and a workspace B on Team, and a workspace-scoped client for A inside an open transaction
- **WHEN** `getWorkspacePlanWith` is called with that client, and again with a client whose query fails
- **THEN** the first returns `pro` without opening another connection or transaction and never B's plan, and the second throws
(test: `apps/api/src/capabilities/plans/plans.db.test.ts`)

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

### Requirement: PLN-39 Action classes raised to do_and_tell or above are counted
`usage.actionClasses.used` SHALL count action classes whose stored level is `do_and_tell` or `do_silently` and higher than the class's default (order `off`, `suggest`, `do_and_tell`, `do_silently`). The defaults every workspace starts with MUST NOT count, so a new free workspace is not at its limit. `limit` SHALL be `maxDoAndTellClasses` and `reached` SHALL be true only when the limit is not null and `used` is at least the limit.

#### Scenario: PLN-39 only classes raised above their default are counted
- **GIVEN** `merge` stored as `do_silently`, `delete` stored as `suggest`, other classes unset, and a second free workspace with no stored levels
- **WHEN** usage is read for a `free` and a `pro` workspace, and for the second free workspace
- **THEN** `used` is 1 (merge), free has `limit` 1 and `reached` true, pro has `limit` null and `reached` false, and the second free workspace has `used` 0 and `reached` false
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
