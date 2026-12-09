## Purpose
The audit log records who changed what. This capability owns `audit_events` and its readers, including the Team CSV export.

## ADDED Requirements

### Requirement: PLN-27 Team admins can export the audit log as CSV
`GET /audit/export?from=&to=` SHALL stream the session workspace's events with `from <= time < to`, oldest first, as `text/csv` with a header row and the columns `time`, `actor_kind`, `actor_id`, `action`, `record_type`, `record_id`, to an admin whose `entitlements` have `auditExport`. Before reading any event it MUST answer 401 without a session, 403 for a member or viewer, 503 `unavailable` when the plan cannot be read, and 403 `plan_limit` on Free or Pro, in that order.

#### Scenario: PLN-27 a Team admin downloads only their workspace's events in range
- **GIVEN** a Team workspace A with events inside and outside a 7-day range, and workspace B with events in the same range
- **WHEN** A's admin calls `GET /audit/export` for the range, and a session with no workspace set queries `audit_events`
- **THEN** the answer is 200 `text/csv` with an attachment filename holding dates only, the header row, then exactly A's in-range events oldest first and none of B's, and the no-workspace session sees no row
(test: `apps/api/src/capabilities/audit/export.db.test.ts`)

#### Scenario: PLN-27 other plans and roles are refused before any read
- **GIVEN** an admin on Free, an admin on Pro, a member and a viewer on Team, a request without a session, and a store that records its calls
- **WHEN** each calls the export with a valid range
- **THEN** the Free and Pro admins get 403 `plan_limit`, the member and viewer get 403, the anonymous call gets 401, and no event was read
(test: `apps/api/src/capabilities/audit/export.test.ts`)

### Requirement: PLN-28 The export covers at most 31 days
`from` and `to` MUST both be present ISO dates or timestamps, `to` MUST be after `from`, and `to` MUST NOT be more than 31 × 24 hours after `from`; otherwise the route SHALL answer 400 `invalid_request` before any query.

#### Scenario: PLN-28 range limits
- **GIVEN** a Team admin and a store that records its calls
- **WHEN** they call the export with no `to`, `from=yesterday`, `to` before `from`, a range of 31 days and 1 second, and exactly 31 days
- **THEN** the first four answer 400 without calling the store, and the last answers 200
(test: `apps/api/src/capabilities/audit/export.test.ts`)

### Requirement: PLN-29 The export holds no field values
The export MUST contain only the six named columns, never `changed_columns`, a name, an email, a field value or mail text, and every cell MUST be quoted when it holds a comma, quote or line break and prefixed with `'` when it starts with `=`, `+`, `-` or `@`.

#### Scenario: PLN-29 columns are fixed and cells are safe
- **GIVEN** audit events whose actor has a display name and email and whose changed columns are named, and the cell value `=cmd,"x"`
- **WHEN** `csvCell` formats that value and a Team admin exports the range
- **THEN** `csvCell` returns `"'=cmd,""x"""`, each data row has exactly six cells, and neither the name, the email nor any changed column name appears in the body
(test: `apps/api/src/capabilities/audit/export.test.ts`)

### Requirement: PLN-30 The export is streamed in keyset batches
The export SHALL read events in batches of at most 1000 ordered by `(occurred_at, id)`, each batch in its own workspace-scoped call, and MUST NOT hold the whole range in memory or one transaction open for the response.

#### Scenario: PLN-30 2500 events arrive once each in three reads
- **GIVEN** 2500 events in range, 40 of them with the same timestamp, and a further event inserted after the first batch was read
- **WHEN** a Team admin exports the range
- **THEN** three batch reads of at most 1000 ran, every event in range at the start appears exactly once in order, and no row repeats
(test: `apps/api/src/capabilities/audit/export.db.test.ts`)

### Requirement: PLN-31 Export failures never look like a complete file
If the first batch cannot be read the route SHALL answer 503 `unavailable` with no CSV; if a later batch fails it MUST abort the response so the client sees an error, and no body, log or error text may hold SQL or event data.

#### Scenario: PLN-31 failures fail closed
- **GIVEN** a Team admin, once with a store that fails on the first batch and once with a store that fails on the second
- **WHEN** each calls the export
- **THEN** the first answers 503 `{"error":"unavailable"}` with no header row, and the second's body stream errors after the first rows, with no error text in it
(test: `apps/api/src/capabilities/audit/export.test.ts`)

### Requirement: PLN-32 Every export is recorded
Before streaming, the route MUST insert one `audit_events` row for the admin with table `audit_export`, and if that insert fails it SHALL answer 503 `unavailable` and stream nothing.

#### Scenario: PLN-32 the export leaves an audit row and fails closed without it
- **GIVEN** a Team admin, once with a working database and once with an audit insert that fails
- **WHEN** each calls the export
- **THEN** the first leaves one event with actor kind `person`, the admin's id, operation `insert` and table `audit_export`, and the second answers 503 with no CSV and no event
(test: `apps/api/src/capabilities/audit/export.db.test.ts`)
