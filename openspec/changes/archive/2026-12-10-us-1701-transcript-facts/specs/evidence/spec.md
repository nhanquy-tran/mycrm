## ADDED Requirements

### Requirement: MTG-37 Evidence can carry the minute of a transcript quote
`field_values` SHALL have a nullable integer `start_seconds` (at least 0) and the evidence store SHALL accept and return it. `GET /evidence/value` and the `ai` entries of the field history SHALL return it as `startSeconds` (a number, or `null` when none). Rows written before this change MUST read as `null`, and a negative value MUST be refused.

#### Scenario: MTG-37 a transcript quote returns its start second and old rows return null
- **GIVEN** a `field_values` row with source type `transcript` and start second 754, an older mail row, and a negative start second
- **WHEN** a member reads `/evidence/value` and the history for both fields, and the store is asked to insert the negative value
- **THEN** the first returns `startSeconds` 754, the mail row returns `null`, and the insert fails with nothing stored
- Test: `apps/api/src/capabilities/evidence/start-seconds.db.test.ts`
