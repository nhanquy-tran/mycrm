## MODIFIED Requirements

### Requirement: EVD-77 applyAiValue validates before it writes
`applyAiValue` MUST reject an unknown field, a value the records POST and PATCH validation helper rejects for that field (non-uuid `companyId`, an `amount` not matching `^\d{1,12}(\.\d{1,2})?$`, empty `firstName`) or missing evidence, before any query, and write no evidence and no column.

#### Scenario: EVD-77 an invalid AI value writes nothing
- **GIVEN** a contact and a deal
- **WHEN** `applyAiValue` is called with `first_name`, with `companyId` `nope`, with `amount` `abc` and `1.234`, and with an empty quote
- **THEN** each call rejects and no evidence row, column change or audit event exists
- Test file: `apps/api/src/capabilities/records/field-locks.db.test.ts`

## ADDED Requirements

### Requirement: DEC-20 applyAiValue is admitted as an internal write
`applyAiValue` SHALL call `admit` with class `internal_write` and actor `system` on its transaction after validation and before any write, and write only when the answer is `run`. It MUST NOT accept a caller-set marker in place of the call.

#### Scenario: DEC-20 the default level lets an AI value through
- **GIVEN** a workspace with no stored level for `internal_write` and a contact
- **WHEN** `applyAiValue` writes `title`
- **THEN** it resolves `{ applied: true }` and the evidence row and column exist
- Test file: `apps/api/src/capabilities/records/admission.db.test.ts`

#### Scenario: DEC-20 a passed admitted marker cannot bypass admission
- **GIVEN** `internal_write` set to `off` and a contact
- **WHEN** `applyAiValue` is called with `{ admitted: true }` cast in
- **THEN** it rejects with `NotAdmittedError` and nothing is written
- Test file: `apps/api/src/capabilities/records/admission.db.test.ts`

### Requirement: DEC-21 A propose or refuse writes nothing
When `admit` answers `propose` or `refuse`, `applyAiValue` MUST reject with `NotAdmittedError` whose message is the admission reason only, and leave evidence, columns and audit events unchanged.

#### Scenario: DEC-21 off and suggest both hold the write
- **GIVEN** a contact and `internal_write` set to `off`, then to `suggest`
- **WHEN** `applyAiValue` writes `title` each time
- **THEN** both reject with `NotAdmittedError` carrying the reason code, and no evidence row, column change or audit event exists
- Test file: `apps/api/src/capabilities/records/admission.db.test.ts`

### Requirement: DEC-22 Admission failure and a wrong tenant fail closed
If `admit` fails (database error) or the transaction's tenant is not `workspaceId`, `applyAiValue` MUST reject with `NotAdmittedError` and write nothing.

#### Scenario: DEC-22 a failing admission read writes nothing
- **GIVEN** a contact and the settings read forced to fail
- **WHEN** `applyAiValue` is called
- **THEN** it rejects with `NotAdmittedError` and no evidence row exists
- Test file: `apps/api/src/capabilities/records/admission.db.test.ts`

#### Scenario: DEC-22 a caller client of another workspace is refused
- **GIVEN** a contact in workspace A and a caller client whose tenant is workspace B
- **WHEN** `applyAiValue` is called for workspace A on that client
- **THEN** it rejects with `NotAdmittedError` and workspace A is unchanged
- Test file: `apps/api/src/capabilities/records/admission.db.test.ts`
