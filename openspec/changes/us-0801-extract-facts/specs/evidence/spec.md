## MODIFIED Requirements

### Requirement: EVD-71 insertValue and recordPersonEdit reject fields outside the list
`insertValue` and `recordPersonEdit` MUST reject a field that is not in `RECORD_FIELDS` for the record table, with an error naming the table and field, before any query, and MUST write no row and no audit event; `insertValue` alone SHALL also accept the form `fact:<predicate>` where the predicate is trimmed, lower-case, 1 to 60 characters and has no control characters, as the evidence field of a fact.

#### Scenario: EVD-71 a snake_case or unknown field is rejected and a listed field is accepted
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` and `recordPersonEdit` are called for `(contacts, R, first_name)` and `(contacts, R, nickname)`, then for `(contacts, R, firstName)`
- **THEN** the first four calls reject with an error naming the table and field and run no query, and the last two store one row each

#### Scenario: EVD-71 a fact field is accepted by insertValue only and malformed ones are rejected
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` is called for `(contacts, R, fact:job title)`, for `fact:`, for `fact:Job Title` and for a 61-character predicate, and `recordPersonEdit` is called for `fact:job title`
- **THEN** the first call stores one row, and the other four reject with an error naming the table and field and run no query
