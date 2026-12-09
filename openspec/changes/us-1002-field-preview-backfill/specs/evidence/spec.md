## MODIFIED Requirements

### Requirement: EVD-71 insertValue and recordPersonEdit reject fields outside the list
`insertValue` and `recordPersonEdit` MUST reject a field not in `RECORD_FIELDS`, naming table and field, before any query and writing nothing. Only `insertValue` and the transaction `findValue` (oldest row matching field, source id, value, or null) also accept `fact:<predicate>` (trimmed, lower-case, 1-60 chars, no control characters). Only `recordPersonEdit`, `getWinningValue` and a transaction's `insertValue` also accept `custom.<key>` (`^[a-z][a-z0-9_]{0,39}$`). Others MUST reject both.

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

#### Scenario: EVD-71 a custom field is accepted by the transaction insertValue only
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` on an evidence transaction is called for `(contacts, R, custom.industry)` with an AI value and full evidence, then for `custom.Bad Key`; the pool-form `insertValue`, `findValue` and `recordValue` are called for `custom.industry`; and `getWinningValue` is called for it
- **THEN** the first insert stores one row, `custom.Bad Key` and the pool-form and other calls reject with an error naming the table and field and run no query, and the winner read returns the stored AI value with its quote
- Test: `apps/api/src/capabilities/evidence/field-allowlist.test.ts`
