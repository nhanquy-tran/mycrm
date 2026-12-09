# customisation Specification

## Purpose
The customisation capability lets an admin add plain no-code fields (text, number, date, choice) to contacts, companies and deals, and lets members fill them in, without custom objects or code.

## Requirements

### Requirement: CUS-01 Custom field tables with forced RLS, audit and isolation
The database SHALL have `custom_field_definitions` and `custom_field_values` tables, each with a `workspace_id` tenant column, row-level security enabled and forced, policies and grants for `mycrm_app`, and the ADR-0010 audit trigger; a workspace MUST see only its own rows and no workspace set MUST see none.

#### Scenario: CUS-01 both tables force RLS, carry grants and audit, and isolate workspaces
- **GIVEN** all migrations have run, and definitions and values in workspaces A and B, connected as `mycrm_app`
- **WHEN** the test reads `pg_class` for both tables, `has_table_privilege('mycrm_app', ...)` and the audit coverage check; acting as A it selects both tables and inserts a definition with B's `workspace_id`; and with no workspace set it selects both
- **THEN** both have `relrowsecurity` and `relforcerowsecurity` true, `mycrm_app` has select, insert and delete on both and update only on values, neither is missing its audit trigger, A sees only its rows, the B insert fails with SQLSTATE 42501, and the unset selection returns zero rows
- Test: `apps/api/src/capabilities/customisation/customisation.db.test.ts`

### Requirement: CUS-02 An admin creates a definition
`POST /customisation/fields` SHALL, for an admin, create a definition from `{ object, key, label, type, choices? }` with the key trimmed and lower-cased, and answer 201 with the definition; a duplicate `(object, key)` MUST answer 409 `duplicate` (also under two concurrent creates, enforced by the unique index), a 51st definition for an object 409 `limit_reached`, and an invalid body 400 `invalid_request` before any write.

#### Scenario: CUS-02 creating, a duplicate and two concurrent creates
- **GIVEN** an admin of workspace A
- **WHEN** they create `contacts` / ` Renewal_Date ` / `date`, create the same key again, and send two concurrent creates of `deals` / `tier`
- **THEN** the first answers 201 with key `renewal_date`, the second 409 `duplicate`, and the concurrent pair gives one 201 and one 409 with one row stored
- Test: `apps/api/src/capabilities/customisation/definitions.db.test.ts`

#### Scenario: CUS-02 invalid definitions answer 400 and the cap answers 409
- **GIVEN** an admin of workspace A with 50 `companies` definitions
- **WHEN** they post an `object` of `tasks`, a key `Bad Key!`, a key `email` on `contacts`, a `choice` without choices, a `text` with choices, a blank label, and a 51st `companies` definition
- **THEN** the first six answer 400 `invalid_request`, the last answers 409 `limit_reached`, and no new row exists
- Test: `apps/api/src/capabilities/customisation/definitions.db.test.ts`

### Requirement: CUS-03 Roles and sessions guard the routes
Definition creation and deletion MUST need `admin`, value writes `member`, and every read `viewer`; a lower role MUST answer 403 and no session 401, before any query.

#### Scenario: CUS-03 each role gets the right answer
- **GIVEN** a viewer, a member, an admin and a store that counts calls
- **WHEN** each calls the create, delete, set-value and both read routes, and a call is made with no session
- **THEN** the viewer and member are refused 403 on create and delete, the viewer is refused 403 on set-value, all three can read, no session answers 401, and refused calls make no store call
- Test: `apps/api/src/capabilities/customisation/routes.test.ts`

### Requirement: CUS-04 Deleting a definition needs confirmation and removes its values
`DELETE /customisation/fields/:id` SHALL require the body `confirmKey` equal to the definition's key, else answer 400 `confirmation_required` and delete nothing; on success it SHALL delete the definition and every value of it and answer 204; a non-uuid or unknown id MUST answer 404.

#### Scenario: CUS-04 delete asks for the key, then removes the definition and its values
- **GIVEN** a definition `tier` on deals with values on two deals, and an admin
- **WHEN** the admin deletes it with no `confirmKey`, with `confirmKey` `other`, then with `tier`, and then deletes a non-uuid id
- **THEN** the first two answer 400 `confirmation_required` and nothing changes, the third answers 204 with the definition and both values gone, and the last answers 404
- Test: `apps/api/src/capabilities/customisation/definitions.db.test.ts`

### Requirement: CUS-05 A member sets and clears a value checked by type
`PUT /customisation/values/:object/:recordId/:key` SHALL store `value` for the record when it fits the definition's type (`text` trimmed 1-1000 characters, `number` matching `^-?\d{1,12}(\.\d{1,6})?$`, `date` a real `YYYY-MM-DD`, `choice` one of the choices), replace an earlier value, and clear the field when `value` is `null`; it MUST set `updated_by` and the workspace from the session and record a person edit `custom.<key>` (value or `null`, caller as editor) in the same transaction.

#### Scenario: CUS-05 each type stores a valid value, replaces it and clears it, recording a person edit each time
- **GIVEN** a member M, a contact, and definitions `notes` (text), `seats` (number), `renewal` (date) and `plan` (choice `basic`, `pro`)
- **WHEN** M sets `Hello `, `12.5`, `2026-02-28` and `pro`, sets `seats` to `20`, and sets `notes` to `null`
- **THEN** all answer 200, the stored values are `Hello`, `20`, `2026-02-28` and `pro` with `updated_by` M, `notes` has no row, there is one person edit per call with editor M (`custom.seats` last `20`, `custom.notes` last `null`), and `getWinningValue` for `custom.seats` returns `20` with source `person`
- Test: `apps/api/src/capabilities/customisation/values.db.test.ts`

### Requirement: CUS-06 Invalid values and missing targets are refused
A value that does not fit the type, an unknown key or an `object` outside `RECORD_TABLES` MUST answer 400 `invalid_request` or 404 `not_found` as stated, and a missing record or another workspace's record or definition MUST answer 404, each writing nothing. If the person edit cannot be stored, the value write MUST roll back and the answer MUST be 503 `unavailable`.

#### Scenario: CUS-06 bad values, bad targets and a failed person edit write nothing
- **GIVEN** a member of workspace A, a contact of A, a contact of workspace B, and the definitions of CUS-05
- **WHEN** they set `seats` to `abc` and `1e3`, `renewal` to `2026-02-30`, `plan` to `gold`, `notes` to an empty string and to 1001 characters, set an unknown key, set a value on B's contact, on a missing contact and on a non-uuid record id, use the object `tasks`, and set `seats` to `5` while the person-edit insert is forced to fail
- **THEN** the first six answer 400 `invalid_request`; the unknown key, B's contact, the missing contact, the non-uuid id and `tasks` answer 404 `not_found`; the last answers 503 `unavailable`; and no value row and no person edit exists
- Test: `apps/api/src/capabilities/customisation/values.db.test.ts`

### Requirement: CUS-07 A record's custom fields are read with their values
`GET /customisation/values/:object/:recordId` SHALL return every definition of the object, oldest first, with the record's value or `null`; it MUST send `cache-control: no-store`, and a missing or other-workspace record MUST answer 404.

#### Scenario: CUS-07 the read merges definitions and values
- **GIVEN** a viewer, a contact with a value for `seats` only, definitions `seats` and `plan` on contacts and one on deals
- **WHEN** the viewer reads the contact's custom fields, and reads a missing contact
- **THEN** the first answers 200 `seats` with its value and `plan` with `null`, no deals definition, `cache-control: no-store`, and the second answers 404
- Test: `apps/api/src/capabilities/customisation/values.db.test.ts`

### Requirement: CUS-08 Deleting a record deletes its custom values, and a merge moves them
Deleting a contact, company or deal SHALL delete that record's `custom_field_values` rows in the same transaction and no other row. Before deleting the dropped contact, `mergeContacts` MUST call `moveCustomValues` on the merge transaction: the kept contact's value wins per definition, the other values move to it with a person edit each, and a failure rolls the merge back.

#### Scenario: CUS-08 deleting a contact, a company or a deal removes only its values
- **GIVEN** contacts C1 and C2, companies P1 and P2 and deals D1 and D2, each with a custom value
- **WHEN** C1, P1 and D1 are deleted
- **THEN** the values of C1, P1 and D1 are gone, and the values of C2, P2 and D2 remain
- Test: `apps/api/src/capabilities/customisation/customisation.db.test.ts`

#### Scenario: CUS-08 a contact merge keeps the kept value and moves the others with their lock
- **GIVEN** contacts K and D, definitions `plan` and `seats` on contacts, K with `plan` `pro`, D with `plan` `basic` and `seats` `12` typed by member M
- **WHEN** `recordsWriter(client).mergeContacts(K, D)` runs in a transaction that commits, and then a second merge runs with `moveCustomValues` forced to fail
- **THEN** after the first, K has `plan` `pro` and `seats` `12`, no value row names D, and `getWinningValue` for K's `custom.seats` returns `12` with source `person` and editor M; the second merge rejects, both of its contacts still exist and their values are unchanged
- Test: `apps/api/src/capabilities/customisation/merge.db.test.ts`

### Requirement: CUS-09 Failures answer 503 and write nothing
A database failure on any route MUST answer 503 `unavailable` with no row written or removed and no store detail in the body.

#### Scenario: CUS-09 a failing store answers 503
- **GIVEN** a store whose queries reject
- **WHEN** an admin creates and deletes a definition, and a member sets a value and an admin reads fields
- **THEN** each answers 503 `unavailable`, the body names no database detail, and no row changed
- Test: `apps/api/src/capabilities/customisation/routes.test.ts`
