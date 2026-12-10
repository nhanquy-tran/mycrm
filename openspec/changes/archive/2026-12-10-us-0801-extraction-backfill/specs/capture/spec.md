## MODIFIED Requirements

### Requirement: CAP-50 Resolution state is tenant data under forced RLS
`capture_items` SHALL carry `resolve_state` (`pending`, `resolved`, `failed`, `extraction_skipped` or `expired`, default `pending`), `resolve_error` and `resolve_claimed_at`, readable and writable only within the item's workspace.

#### Scenario: CAP-50 another workspace and no workspace cannot see or change resolution state
- **GIVEN** a released item in workspace A, connected as `mycrm_app`
- **WHEN** acting as B it selects A's row and updates its `resolve_state` to `resolved`, and with no workspace set it selects all rows
- **THEN** B sees nothing, its update changes 0 rows, and the unset selection returns 0 rows
- Test: `apps/api/src/capabilities/capture/resolve.db.test.ts`
