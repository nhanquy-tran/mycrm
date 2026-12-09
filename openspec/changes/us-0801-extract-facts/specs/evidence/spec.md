## MODIFIED Requirements

### Requirement: EVD-71 insertValue and recordPersonEdit reject fields outside the list
`insertValue` and `recordPersonEdit` MUST reject a field that is not in `RECORD_FIELDS` for the record table, with an error naming the table and field, before any query, and MUST write no row and no audit event. Only `insertValue` and the transaction lookup `findValue` (oldest row matching field, source id and value, or null) SHALL also accept `fact:<predicate>`, the predicate trimmed, lower-case, 1 to 60 characters, no control characters; every other evidence method MUST reject it.

#### Scenario: EVD-71 a snake_case or unknown field is rejected and a listed field is accepted
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` and `recordPersonEdit` are called for `(contacts, R, first_name)` and `(contacts, R, nickname)`, then for `(contacts, R, firstName)`
- **THEN** the first four calls reject with an error naming the table and field and run no query, and the last two store one row each
- Test: `apps/api/src/capabilities/evidence/field-allowlist.test.ts`

#### Scenario: EVD-71 a fact field is accepted by insertValue and findValue only and malformed ones are rejected
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` on an evidence transaction is called for `(contacts, R, fact:job title)` with value `Buyer` and source `m1`, then for `fact:`, `fact:Job Title` and a 61-character predicate; `findValue` in the same transaction looks up `(fact:job title, m1, Buyer)` and `(fact:job title, m1, CEO)`; and `recordValue`, `recordPersonEdit`, `getWinningValue` and `listValues` are called for `(contacts, R, fact:job title)`
- **THEN** the first insert stores one row, the next three reject with an error naming the table and field and run no query, `findValue` returns the stored row for `Buyer` and null for `CEO`, and the four other methods reject with an error naming the table and field, run no query and write no row or review item
- Test: `apps/api/src/capabilities/evidence/fact-field.db.test.ts`
