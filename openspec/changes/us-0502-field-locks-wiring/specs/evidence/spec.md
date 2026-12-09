## ADDED Requirements

### Requirement: EVD-70 One field allow-list per record table, keyed by view property name
The evidence capability SHALL export `RECORD_FIELDS`, mapping each table in `RECORD_TABLES` (`contacts`, `companies`, `deals`) to its allowed fields named as the record view properties (`firstName`, not `first_name`).

#### Scenario: EVD-70 the allow-list names the view properties of each table
- **GIVEN** the exported `RECORD_FIELDS` and `RECORD_TABLES`
- **WHEN** the test reads them
- **THEN** every table in `RECORD_TABLES` has a list, `contacts` holds `firstName`, `lastName`, `email`, `phone`, `title` and `companyId`, `companies` holds `name` and `domain`, `deals` holds `name`, `stageId`, `companyId`, `contactId` and `amount`, and no field contains an underscore

### Requirement: EVD-71 insertValue and recordPersonEdit reject fields outside the list
`insertValue` and `recordPersonEdit` MUST reject a field that is not in `RECORD_FIELDS` for the record table, with an error naming the table and field, before any query, and MUST write no row and no audit event.

#### Scenario: EVD-71 a snake_case or unknown field is rejected and a listed field is accepted
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` and `recordPersonEdit` are called for `(contacts, R, first_name)` and `(contacts, R, nickname)`, then for `(contacts, R, firstName)`
- **THEN** the first four calls reject with an error naming the table and field and run no query, and the last two store one row each
