## Purpose

The evidence ledger stores every AI-written field value with the evidence that backs it so a member can check any value (ADR-0004). This capability also lets a member read a field's full value history, AI values and person edits, over HTTP and see it on record pages.

## ADDED Requirements

### Requirement: EVD-30 A field's value history is returned newest first with evidence and person edits
`GET /records/:table/:id/fields/:field/history` SHALL return the field's AI-written values (`field_values`) and person edits (`person_edits`) merged newest first, in keyset pages on `(created_at, id)` with a `next` cursor and `cache-control: no-store`. An entry with `kind` `ai` SHALL have `value`, `sourceType`, `sourceId`, `quote`, `model`, `task`, `confidence` (a number) and `createdAt`; an entry with `kind` `person` SHALL have `value`, `editedBy` and `createdAt` and no quote or model.

#### Scenario: EVD-30 history merges AI values and person edits newest first
- **GIVEN** a contact with, for `email` in time order, an AI value, a person edit (inserted directly into `person_edits`), then a later AI value, and one AI value for `phone`
- **WHEN** a member requests the `email` history
- **THEN** the response is 200 with three `email` entries newest first: `ai` with its evidence and a numeric `confidence`, `person` with `editedBy` and no `quote`, `model` or `confidence`, then `ai`; `next` null; and the header `cache-control: no-store`

#### Scenario: EVD-30 history pages across both tables without repeats and a bad cursor answers 400
- **GIVEN** three AI values and two person edits for `email`, interleaved in time, and `limit=2`
- **WHEN** the member follows `next` until it is null, then sends a cursor whose time is `2026-12-09 10:00:00+00` (not the UTC microsecond form) and one whose id is not a uuid
- **THEN** the pages hold 2, 2 and 1 distinct entries in `(created_at, id)` descending order, and both bad cursors answer 400 `invalid_cursor` without a query

### Requirement: EVD-31 Invalid input and store failures have a clear answer
The route SHALL answer 404 `not_found` for a non-uuid `:id`, a `:table` other than `contacts` or `companies` and a `:field` outside that table's fields, 400 `invalid_request` for a bad `limit`, 400 `invalid_cursor` for a malformed cursor, 401 without a session and 503 `unavailable` on a database failure, and SHALL run no query for the 404 and 400 cases.

#### Scenario: EVD-31 bad id, table, field and limit answer 404 and 400 without a query
- **GIVEN** a signed-in member and a pool whose `connect` is a spy
- **WHEN** the route is called with id `nope`, table `deals`, field `salary`, and `limit=0`
- **THEN** the first three answer 404, `limit=0` answers 400, and `connect` was never called for the 404 cases

#### Scenario: EVD-31 a database failure answers 503 and no session answers 401
- **GIVEN** a pool whose `connect` rejects
- **WHEN** a signed-in member requests a history, and a request without a session does the same
- **THEN** the first answers 503 `unavailable` with no entries, the second answers 401

### Requirement: EVD-32 Viewers can read history
The route SHALL be readable by every signed-in role, including `viewer`.

#### Scenario: EVD-32 a viewer reads a history
- **GIVEN** a viewer session and one `email` value
- **WHEN** the viewer requests the `email` history
- **THEN** the response is 200 with that entry

### Requirement: EVD-33 History is isolated per workspace and empty when nothing exists
The route SHALL return only rows of the session's workspace, from both `field_values` and `person_edits`, and SHALL answer 200 with an empty page for a record with no values.

#### Scenario: EVD-33 another workspace's values and a record with none give an empty page
- **GIVEN** workspace B has an `email` AI value and an `email` person edit for record R, and workspace A has none, connected as `mycrm_app`
- **WHEN** a member of A requests the `email` history of R, and of a record id that does not exist
- **THEN** both answer 200 with `items` empty and `next` null

### Requirement: EVD-34 The web client maps history responses
`createEvidenceApi` SHALL return the page on 200 and an error result with a message on 400, 404 and 503, and MUST NOT throw on a network failure.

#### Scenario: EVD-34 the client maps 200, 404, 503 and a network failure
- **GIVEN** a fake `fetch`
- **WHEN** `history` is called and the fetch answers 200, 404, 503, then rejects
- **THEN** the results are ok with the page, then an error with a message each, and nothing throws

### Requirement: EVD-35 The history panel shows entries, empty and error states
`ValueHistoryPanel` SHALL list each AI entry's value, confidence, model, source type, time and quote and each person entry's value, "Edited by a person" and time, offer "Load more" while `next` is set, show "No values for this field yet." when empty, and show an alert with Retry on a failed first load.

#### Scenario: EVD-35 the panel lists entries and loads more
- **GIVEN** a client returning a person entry and an AI entry with a `next` cursor, then one more AI entry
- **WHEN** the panel opens and the member clicks "Load more"
- **THEN** it shows the person entry with its value and "Edited by a person" and no confidence, the AI entry with value, confidence as a percentage, model, source type and quote, then three entries, and no "Load more" button

#### Scenario: EVD-35 the panel shows a retryable error and the empty state
- **GIVEN** a client that first fails, then returns an empty page
- **WHEN** the panel opens and the member clicks Retry
- **THEN** an alert with Retry is shown first, then "No values for this field yet."

### Requirement: EVD-36 Detail pages open the panel per field
The contact and company detail pages SHALL show a "History" button next to the "Why?" button on contact `firstName`, `lastName`, `email`, `phone`, `title` and company `name`, `domain` that opens the panel for that field, requesting the same `field` key as the "Why?" button, and closes any other open panel.

#### Scenario: EVD-36 the History button on a contact field opens that field's panel
- **GIVEN** the contact detail page with a fake client
- **WHEN** the member clicks "History" on `firstName`, then on `phone`
- **THEN** the history client was asked for `firstName` then `phone`, the same keys the "Why?" buttons on those rows send, and only the `phone` panel is shown

### Requirement: EVD-37 Quoted mail text is shown as text
The panel MUST render `quote` and `value` as plain text, never as HTML.

#### Scenario: EVD-37 a quote containing markup is not interpreted
- **GIVEN** an entry whose quote is `<img src=x onerror=alert(1)><b>hi</b>`
- **WHEN** the panel renders it
- **THEN** the literal text is visible and the document contains no `img` or `b` element from it

### Requirement: EVD-38 A field is keyed by its record view property name
`field_values.field` and `person_edits.field` SHALL hold the contact or company view property name (`firstName`, `lastName`, `email`, `phone`, `title`, `name`, `domain`), the key the history route and the source popover both request; the history route MUST answer 404 for a column name such as `first_name`. Writes are enforced by #118's allow-list; until it lands only #68 and this route read these keys and nothing writes person edits.

#### Scenario: EVD-38 a value stored under firstName is found by that key and not by the column name
- **GIVEN** an AI value and a person edit stored for contact R with field `firstName`
- **WHEN** a member requests the history of `firstName`, then of `first_name`
- **THEN** the first answers 200 with both entries, the second answers 404 `not_found`
