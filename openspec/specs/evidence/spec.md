# evidence Specification

## Purpose
The evidence ledger stores every AI-written field value together with the evidence that backs it — the source object, quote, model, task, time and confidence — so a member can check any value in one click (ADR-0004). This capability delivers the ledger table and the store that writes and reads it.

## Requirements

### Requirement: EVD-01 Field values table with forced RLS and audit
The database SHALL have a `field_values` table with a `workspace_id` tenant column, row-level security enabled and forced, a select and an insert policy for the app role `mycrm_app`, grants to `mycrm_app`, and the ADR-0010 `audit_row_change` trigger.

#### Scenario: EVD-01 migration creates the table with forced RLS, grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class` for `field_values`, `has_table_privilege('mycrm_app', 'field_values', <privilege>)` for select, insert, update and delete, and the audit coverage check
- **THEN** the table has `relrowsecurity` and `relforcerowsecurity` true, `mycrm_app` has select and insert but not update or delete, and the table is not reported as missing its audit trigger

### Requirement: EVD-02 Every AI-written value requires complete evidence in the database
An AI-written value SHALL NOT be stored without complete evidence: `quote`, `model`, `task`, `confidence`, `source_type` and `source_id` MUST be non-blank and non-null, `confidence` MUST be between 0 and 1, and `source_type` MUST be one of `message`, `event`, `transcript` or `note`; the database SHALL enforce this.

#### Scenario: EVD-02 an insert missing any evidence column fails
- **GIVEN** a workspace A and a complete evidence row
- **WHEN** the table owner inserts a row missing `quote`, then `model`, then `task`, then `confidence`, then `source_type`, then `source_id`, one column at a time
- **THEN** each insert fails with SQLSTATE 23502 and no such row exists

#### Scenario: EVD-02 out-of-range confidence and an unknown source type fail, a complete row succeeds
- **GIVEN** a workspace A
- **WHEN** the table owner inserts a row with `confidence` 1.5, a row with `source_type` `web`, and a complete row with `confidence` 0.9 and `source_type` `message`
- **THEN** the first two fail with SQLSTATE 23514 and only the complete row exists

### Requirement: EVD-03 The store writes and reads evidence-backed values
`insertValue` SHALL store one value for a record field with its `source_type`, `source_id`, `quote`, `model`, `task`, `confidence` and `created_at`, and `listValues` SHALL return that field's values newest first; each insert SHALL be audited with its actor.

#### Scenario: EVD-03 the store writes and reads an evidence-backed value newest first
- **GIVEN** a workspace A, a record id R and field `email`, and an actor `system`
- **WHEN** `insertValue` writes two values for `(contacts, R, email)`, the second with `confidence` 0.9, and `listValues` then reads `(contacts, R, email)`
- **THEN** the two rows are returned newest first with the second insert's `value`, `quote`, `model`, `task`, `source_type` and `source_id` intact and its `confidence` equal to the number `0.9` (not a string), and each insert produced one `field_values` audit event with actor kind `system`

### Requirement: EVD-04 Missing evidence and store failures fail closed
`insertValue` MUST reject a value whose `quote`, `model`, `task`, `confidence`, `source_type` or `source_id` is missing or blank, a non-uuid `record_id` or a `record_table` outside `RECORD_TABLES`, before any query; a database failure SHALL reject without writing a row.

#### Scenario: EVD-04 missing evidence and a bad record id are rejected before any query
- **GIVEN** a workspace A and a store whose pool `connect` is a spy
- **WHEN** `insertValue` is called with a blank `quote`, then `model`, then `task`, then `source_id`, a missing `confidence`, a missing `source_type`, a `record_id` of `nope` and a `record_table` of `deals`
- **THEN** every call rejects, `connect` was never called, and no `field_values` row or audit event exists

#### Scenario: EVD-04 a store failure rejects with no row
- **GIVEN** a workspace A and a pool whose `connect` rejects
- **WHEN** `insertValue` is called with a complete value
- **THEN** the call rejects with the pool's error and no `field_values` row exists

### Requirement: EVD-05 Evidence is isolated per workspace
Rows in `field_values` SHALL be visible and writable only within their workspace under row-level security; `workspace_id` MUST come from the workspace context, not caller input.

#### Scenario: EVD-05 another workspace and no workspace see nothing
- **GIVEN** rows for workspaces A and B, connected as the app role `mycrm_app`
- **WHEN** acting as A it selects `field_values`, inserts a row with B's `workspace_id`, and with no workspace set selects `field_values`
- **THEN** A sees only its rows, the B insert fails with SQLSTATE 42501, and the unset selection returns zero rows

### Requirement: EVD-06 The ledger is append-only for the app role
`mycrm_app` SHALL have no update or delete policy or grant on `field_values`, and an update or delete by `mycrm_app` MUST fail.

#### Scenario: EVD-06 the app role cannot update or delete a value
- **GIVEN** a row in workspace A, connected as the app role `mycrm_app`
- **WHEN** it updates the row's `value` and deletes the row
- **THEN** both fail with SQLSTATE 42501 and the row is unchanged

### Requirement: EVD-50 The API returns the newest evidence for a record field
`GET /evidence/value?recordTable=&recordId=&field=` SHALL return `{ value }` where `value` is the newest `field_values` row for that record field in the caller's workspace as `FieldEvidenceView` (value, quote, model, task, sourceType, confidence as a number, createdAt), or `null` when none exists. It MUST be readable by every role, send `cache-control: no-store`, and take the workspace from the session.

#### Scenario: EVD-50 the route returns the newest value with its evidence
- **GIVEN** a viewer in workspace A and a store with two values for `(contacts, R, email)`, the newer with confidence 0.9
- **WHEN** the viewer requests the route for `(contacts, R, email)`, and then for a field with no values
- **THEN** the first answer is 200 with the newer value's quote, model, task, sourceType, `confidence` 0.9 and createdAt and `cache-control: no-store`, and the second is 200 `{ value: null }`

### Requirement: EVD-51 Invalid queries and failures answer with a status
A missing or blank `field`, a `field` over 100 characters, a `recordTable` outside the store's record table list or a non-uuid `recordId` MUST answer 400 `invalid_request` before any query; no session MUST answer 401; a store failure MUST answer 503 `unavailable` with no evidence in the body.

#### Scenario: EVD-51 bad queries answer 400 without a query and a store failure answers 503
- **GIVEN** a member and a store that counts calls
- **WHEN** the member requests with no `field`, a blank `field`, `recordTable=deals` and `recordId=nope`, then with a valid query while the store rejects, then with no session
- **THEN** the four bad requests answer 400 `invalid_request` and the store is not called, the failing one answers 503 `unavailable`, and the unauthenticated one answers 401

### Requirement: EVD-52 Evidence is isolated per workspace
The route MUST return only the caller's workspace's evidence; another workspace's record MUST read as `{ value: null }`.

#### Scenario: EVD-52 another workspace's evidence is not returned
- **GIVEN** a stored value for record R in workspace A and a member of workspace B
- **WHEN** the member of B requests `(contacts, R, email)`
- **THEN** the answer is 200 `{ value: null }` and the body contains nothing of A's quote

### Requirement: EVD-53 The route reads the real ledger under row-level security
The route SHALL read through the evidence store inside the workspace context, so a stored value comes back with its confidence as a number.

#### Scenario: EVD-53 a value written to the ledger is read back through the route
- **GIVEN** the migrated database and a value inserted for workspace A with confidence 0.9
- **WHEN** a member of A requests it through the app, and a member of B requests the same ids
- **THEN** A's answer carries the quote and `confidence` 0.9 as a number, and B's is `{ value: null }`

### Requirement: EVD-54 The popover shows quote, model, time and confidence
The contact detail view SHALL have a "Why?" button beside `firstName`, `lastName`, `email`, `phone` and `title`, and the company detail view beside `name` and `domain`, each requesting that property name as `field`. When clicked, it SHALL load the evidence and show the quote, the model, the time and the confidence as a whole percent, when the evidence value equals the displayed value.

#### Scenario: EVD-54 clicking Why? shows the evidence
- **GIVEN** a contact detail whose email is `ana@acme.test` and a client returning evidence for it with quote "reach me at ana@acme.test", model `m1`, confidence 0.9
- **WHEN** the member clicks "Why?" beside the email
- **THEN** the client was called with `(contacts, <id>, email)`, the popover shows the quote, `m1`, a date and time, and "90%", and the button has `aria-expanded` true

### Requirement: EVD-55 A value without matching evidence says so
When the ledger has no value, its newest value is `null`, empty or blank, the displayed field is empty, or the two differ after trimming, the popover MUST show "No AI source recorded for this value." and MUST NOT show a quote. An empty displayed field MUST NOT trigger a request.

#### Scenario: EVD-55 no evidence, a mismatch, a null value and an empty field show no AI source
- **GIVEN** a contact detail and four cases: a client returning `null`; evidence whose value is `old@acme.test` while the field shows `new@acme.test`; evidence whose value is `null` while the `phone` field is empty; and an empty `title` field with a client that counts calls
- **WHEN** the member clicks "Why?" in each case
- **THEN** all four show "No AI source recorded for this value.", none shows a quote, and the empty `title` case makes no client call

### Requirement: EVD-56 Quotes render as plain text
The popover MUST render the quote as text only, never as HTML, markdown or a link.

#### Scenario: EVD-56 a quote containing markup is shown literally
- **GIVEN** evidence whose quote is `<img src=x onerror=alert(1)> [link](http://evil.test)`
- **WHEN** the member opens the popover
- **THEN** the quote text appears literally, with no `img` element and no link in the popover

### Requirement: EVD-57 A failed load shows an alert and can be retried or closed
A failed request MUST show an inline alert with Retry inside the popover without breaking the page; Retry SHALL request again; Escape or a second click on the button MUST close the popover.

#### Scenario: EVD-57 a failed load shows Retry, and Escape closes
- **GIVEN** a client that fails once and then returns evidence
- **WHEN** the member opens the popover, clicks Retry, then presses Escape
- **THEN** an alert shows first, the evidence shows after Retry, and the popover is gone after Escape

### Requirement: EVD-58 The evidence client maps results and never throws
`createEvidenceApi` SHALL call the route with `credentials: "same-origin"` and map 200 to the value (or null), 400, 401 and 503 to an error result, and a network failure to an error result.

#### Scenario: EVD-58 the client maps statuses to results
- **GIVEN** a fake `fetch` answering 200 with a value, 200 with `null`, 400, 401, 503 and a rejected promise
- **WHEN** the client is called for each
- **THEN** it returns ok with the value, ok with null, and an error result for the other four, and never throws
