# plans Specification

## Purpose
Plans decide what a workspace may use. This capability stores one plan per workspace and holds every plan limit in a single pure function.

## Requirements

### Requirement: PLN-01 Entitlements are one pure function
`entitlements(plan)` SHALL be the only place plan limits are defined. Free MUST allow at most one action class at `do_and_tell`, no `do_silently`, no weekly memory review and no audit export; Pro MUST allow every autonomy level and the weekly memory review but no audit export; Team MUST be Pro plus audit export. People, capture and evidence are unlimited on every plan.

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
