## ADDED Requirements

### Requirement: PLN-13 A level above the plan is refused with 403 plan_limit
`PUT /settings/autonomy` SHALL answer 403 `plan_limit` and write nothing when the level is `do_silently` and `entitlements` of the workspace's plan does not allow it; `off`, `suggest` and `do_and_tell` MUST be accepted on every plan without reading the plan.

#### Scenario: PLN-13 free refuses do_silently and pro accepts it
- **GIVEN** an admin of a free workspace and an admin of a pro workspace
- **WHEN** each sends PUT `merge` `do_silently`
- **THEN** the free admin gets 403 `plan_limit` with no row and no audit event, the pro admin gets 200 (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

#### Scenario: PLN-14 lowering is always allowed and needs no plan read
- **GIVEN** a free workspace with `merge` stored at `do_silently` and a plan read that fails
- **WHEN** the admin sends PUT `merge` `suggest`, then `do_and_tell`, then `off`
- **THEN** each answers 200 and the stored level follows (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

#### Scenario: PLN-15 an unreadable plan answers 503
- **GIVEN** a plan read that fails
- **WHEN** an admin sends PUT `merge` `do_silently`
- **THEN** the answer is 503 `unavailable` and no row is written (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

### Requirement: PLN-16 admit caps a stored level at the plan's highest level
`admit` SHALL read the stored level and the workspace plan in the same statement and, when the stored level is above the plan's highest allowed level, MUST use that highest level, for people, agents and agent tokens; an unknown or missing plan counts as `free`, and a failing read MUST refuse with `unavailable`.

#### Scenario: PLN-16 a stored do_silently on free runs as do_and_tell
- **GIVEN** `merge` stored at `do_silently` and a plan of `free`, `pro`, then `gold` and null
- **WHEN** `admit` runs for an agent each time
- **THEN** free, gold and null answer run with `notify: true` and level `do_and_tell`, pro answers run with `notify: false` (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

#### Scenario: PLN-17 defaults are not capped and a read failure refuses
- **GIVEN** a free workspace with no rows, then a query that throws
- **WHEN** `admit` runs for `read` as an agent
- **THEN** the first answer is run with level `do_silently` and the second is refuse `unavailable` (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

#### Scenario: PLN-18 a downgrade never leaves more autonomy on
- **GIVEN** a pro workspace with `merge` at `do_silently` whose plan is then set to `free` directly in the database, with no lowering
- **WHEN** `admit` runs for `merge`
- **THEN** it answers run with `notify: true` (test: `apps/api/src/capabilities/decisions/plan-cap.db.test.ts`)

### Requirement: PLN-19 lowerStoredLevels lowers only this workspace's levels above the plan
`lowerStoredLevels(client, workspaceId, plan)` SHALL set every stored `do_silently` of that workspace to `do_and_tell` when the plan does not allow `do_silently`, set `updated_by` to null, change no other row and return the number lowered; for a plan that allows it, it MUST change nothing.

#### Scenario: PLN-19 only the downgraded workspace's rows are lowered
- **GIVEN** workspaces A and B, each with `merge` at `do_silently` and `stage_move` at `suggest`
- **WHEN** `lowerStoredLevels` runs for A with `free`, then for A with `pro`
- **THEN** the first returns 1 and A's `merge` is `do_and_tell`, the second returns 0, A's `stage_move` and all of B's rows are unchanged (test: `apps/api/src/capabilities/decisions/plan-cap.db.test.ts`)
