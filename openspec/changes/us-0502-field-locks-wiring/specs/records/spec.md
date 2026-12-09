## ADDED Requirements

### Requirement: EVD-72 A person's PATCH records a person edit per field
`PATCH /records/contacts/:id`, `PATCH /records/companies/:id` and `PATCH /records/deals/:id` SHALL, for each field in the body, store one person edit in the same transaction as the column update, with the field under its view name, the trimmed value (`null` for a cleared field) and the caller as editor.

#### Scenario: EVD-72 patching fields records one person edit each
- **GIVEN** a member M of workspace A, a contact, a company and a deal
- **WHEN** M patches the contact with `first_name` and `phone: null`, the company with `domain`, and the deal with `amount`
- **THEN** the person edits hold `firstName`, `phone` (value null), `domain` and `amount` with editor M, each in the same transaction as its update, and `getWinningValue` returns each with source `person`

### Requirement: EVD-73 A failed or refused PATCH records no edit
A PATCH that answers 400, 403, 404 or 503 MUST leave no person edit and no changed column; if storing the edit fails the column update MUST roll back and the answer MUST be 503.

#### Scenario: EVD-73 refused and failed patches leave no edit
- **GIVEN** a contact of workspace A, a viewer V, a member M, and a person-edit insert forced to fail
- **WHEN** V patches it, M patches a missing id, M patches it with an invalid body, and M patches it while the edit insert fails
- **THEN** the answers are 403, 404, 400 and 503, no person edit exists, and the contact is unchanged

### Requirement: EVD-74 applyAiValue writes the column when the field is not locked
`applyAiValue` SHALL append the evidence value through the evidence insert transaction form and, when the field has no person edit, write the value to the record column.

#### Scenario: EVD-74 an AI value for an unlocked field is stored and applied
- **GIVEN** a contact whose `title` has no person edit
- **WHEN** `applyAiValue` is called for `title` with full evidence
- **THEN** one evidence row exists, the contact's `title` holds the value, and the result is `{ applied: true }`

### Requirement: EVD-75 A person's edit wins and stays over later AI writes
When a field has a person edit, `applyAiValue` MUST append the evidence value but MUST NOT change the record column, and a person's edit after an AI value MUST replace it, including a cleared field.

#### Scenario: EVD-75 the AI never overwrites a person's value, including an empty one
- **GIVEN** a contact where an AI value set `title`, then M patched `title` to `Owner`, and M patched `phone` to null
- **WHEN** `applyAiValue` writes `title` with confidence 1 and writes `phone`
- **THEN** both evidence rows are appended, `title` stays `Owner` and `phone` stays null, and both results are `{ applied: false, reason: 'locked' }`

### Requirement: EVD-76 An AI write and a person's edit cannot interleave
`applyAiValue` and the PATCH MUST serialise on the record row, so the person's value is the column's final value in either order.

#### Scenario: EVD-76 a person's edit and an AI write racing leave the person's value
- **GIVEN** a contact whose row a test transaction holds locked
- **WHEN** `applyAiValue` for `title` and M's PATCH of `title` are both started, then the lock is released
- **THEN** both finish and the contact's `title` is M's value

### Requirement: EVD-77 applyAiValue validates before it writes
`applyAiValue` MUST reject an unknown field, a value invalid for its column (non-uuid `companyId`, non-numeric `amount`, empty `firstName`) or missing evidence, and write no evidence and no column.

#### Scenario: EVD-77 an invalid AI value writes nothing
- **GIVEN** a contact and a deal
- **WHEN** `applyAiValue` is called with `first_name`, with `companyId` `nope`, with `amount` `abc`, and with an empty quote
- **THEN** each call rejects and no evidence row, column change or audit event exists

### Requirement: EVD-78 applyAiValue fails closed
If the lock, the evidence insert, the winner read or the column update fails, `applyAiValue` MUST reject and leave the evidence and the column unchanged.

#### Scenario: EVD-78 a failed winner read writes nothing
- **GIVEN** a contact and a winner read forced to fail
- **WHEN** `applyAiValue` is called
- **THEN** it rejects, no evidence row exists and the column is unchanged

### Requirement: EVD-79 The lock path is isolated per workspace
`applyAiValue` and the PATCH edit MUST NOT read or change another workspace's record, evidence or edits.

#### Scenario: EVD-79 another workspace's record is not found and nothing is written
- **GIVEN** a contact owned by workspace B and a member M of workspace A
- **WHEN** M patches B's contact id and `applyAiValue` is called for it as workspace A
- **THEN** the PATCH answers 404, `applyAiValue` rejects with not found, and B has no new evidence or person edit
