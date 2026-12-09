## Purpose
Plans decide what a workspace may use. This capability stores one plan per workspace and holds every plan limit in a single pure function.

## ADDED Requirements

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
