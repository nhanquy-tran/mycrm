## MODIFIED Requirements

### Requirement: EVD-71 insertValue and recordPersonEdit reject fields outside the list
`insertValue` and `recordPersonEdit` MUST reject a field that is not in `RECORD_FIELDS` for the record table, with an error naming the table and field, before any query, and MUST write no row and no audit event. Only `recordPersonEdit` and `getWinningValue` SHALL also accept `custom.<key>` with `<key>` matching `^[a-z][a-z0-9_]{0,39}$`; `insertValue` MUST reject every custom field.

#### Scenario: EVD-71 a snake_case or unknown field is rejected and a listed field is accepted
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` and `recordPersonEdit` are called for `(contacts, R, first_name)` and `(contacts, R, nickname)`, then for `(contacts, R, firstName)`; then `recordPersonEdit` is called for `(contacts, R, custom.renewal_date)` and `(contacts, R, custom.Bad Key)`, `insertValue` for `(contacts, R, custom.renewal_date)`, and `getWinningValue` for `(contacts, R, custom.renewal_date)`
- **THEN** the first four calls reject with an error naming the table and field and run no query, the two `firstName` calls store one row each, the `custom.renewal_date` person edit stores one row, `custom.Bad Key` and the custom `insertValue` reject with an error naming the table and field and run no query, and the winner read returns the custom edit with source `person`
- Test: `apps/api/src/capabilities/evidence/field-allowlist.test.ts`
