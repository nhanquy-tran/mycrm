## Purpose

Living memory keeps facts about people, companies and deals with the time they were true (ADR-0006). Facts are appended, a contradicting fact retires the old one, and members can read them with their history and as of a date.

## ADDED Requirements

### Requirement: MEM-20 Facts list route returns current and retired facts with their source
The API SHALL answer `GET /records/:table/:id/facts` for `contacts`, `companies` and `deals` with a keyset page (limit 50, order `recorded_at desc, id desc`) of that record's facts, active and retired, each with predicate, object, `validFrom`, `validTo`, `retiredAt` and source; an `ai` fact MUST carry the confidence, model, source type and quote of its evidence, and a `person` fact MUST carry no confidence.

#### Scenario: MEM-20 lists active and retired facts with evidence confidence
- **GIVEN** contact C with a retired `stage` fact, an active `stage` AI fact citing evidence with confidence 0.8, and a person fact
- **WHEN** a member requests the facts of C
- **THEN** all three are returned newest first, the AI fact has confidence 0.8 and its model, the retired fact has `validTo` and `retiredAt`, and the person fact has no confidence

#### Scenario: MEM-20 pages with a cursor and refuses a malformed one
- **GIVEN** contact C with 60 facts
- **WHEN** a member requests the facts, then the `next` cursor, then a malformed cursor
- **THEN** the pages hold 50 and 10 facts with no repeat or gap, `next` of the last page is null, and the malformed cursor answers 400

### Requirement: MEM-21 Facts list can be limited to what was true on a date
The route SHALL accept `asOf` (ISO 8601 UTC timestamp) and then return only facts with `valid_from <= asOf` and (`valid_to` null or `valid_to > asOf`), retired facts included; an invalid `asOf` MUST answer 400.

#### Scenario: MEM-21 as-of returns the fact that was true then, including a retired one
- **GIVEN** contact C with `stage` Lead valid 1 Jan to 1 Mar (retired) and `stage` Customer valid from 1 Mar
- **WHEN** a member requests the facts with `asOf` 1 Feb and then with `asOf` 1 Apr
- **THEN** the first returns only Lead and the second only Customer

#### Scenario: MEM-21 an invalid asOf answers 400
- **GIVEN** contact C
- **WHEN** a member requests the facts with `asOf=yesterday`
- **THEN** the answer is 400 and no query ran

### Requirement: MEM-22 Facts route failures have fixed answers and isolate workspaces
The route SHALL answer 401 without a session, 404 for a non-uuid id (before any query), a table outside the allowlist, or a record not visible in the caller's workspace, and 503 on a database failure, and MUST NOT return facts of another workspace.

#### Scenario: MEM-22 status codes for bad id, unknown table, other workspace, no session and database failure
- **GIVEN** contact C in workspace A, contact D in workspace B, and a store that can be made to fail
- **WHEN** the route is called with id `abc`, table `tasks`, D's id as a member of A, no session, and with the store failing
- **THEN** the answers are 404, 404, 404, 401 and 503, and the first two ran no query

#### Scenario: MEM-22 no tenant set sees nothing
- **GIVEN** facts exist for contact C
- **WHEN** the page query runs as `mycrm_app` with no workspace set
- **THEN** it returns no rows

### Requirement: MEM-23 The web client maps the facts route to results
The web `FactsApi` SHALL call the route with `asOf` and `cursor` when given and return `ok` with the page, or `error` on any non-200 status or network failure.

#### Scenario: MEM-23 client sends asOf and cursor and maps failures
- **GIVEN** a fake `fetch`
- **WHEN** the client lists with `asOf` and a cursor, then the fetch answers 503, then rejects
- **THEN** the first request URL carries both parameters and the next two results are `error`

### Requirement: MEM-24 The facts panel shows current facts with source and confidence and retired facts struck through
The `FactsPanel` SHALL list current facts with the source ("Edited by a person", or AI with model and confidence percent) and retired facts inside `<del>` with their valid dates, render fact text as text, show an empty message with no facts, an alert with Retry on failure, and "Load more" when a next cursor exists.

#### Scenario: MEM-24 current and retired facts are shown with source, confidence and dates
- **GIVEN** a page with an AI fact (confidence 0.8), a person fact, a retired fact, and an object `<b>x</b>`
- **WHEN** the panel renders
- **THEN** the AI fact shows 80% and its model, the person fact shows "Edited by a person", the retired fact is inside `<del>` with its dates, and `<b>x</b>` appears as text, not markup

#### Scenario: MEM-24 empty, error with retry and load more
- **GIVEN** a client that returns an empty page, then an error, then a page with a next cursor
- **WHEN** the panel renders, the member presses Retry, and presses Load more
- **THEN** the empty message shows first, the alert "We could not load facts." and Retry show on error, and Load more appends the next page

### Requirement: MEM-25 The as-of date shows what was true then
The `FactsPanel` SHALL have a date input; choosing a date MUST request facts with `asOf` at the end of that day in UTC and show them under "As of <date>", and clearing it MUST return to the full list.

#### Scenario: MEM-25 choosing and clearing a date
- **GIVEN** the panel showing all facts
- **WHEN** the member picks 2026-02-01 and then clears the date
- **THEN** the client is called with `asOf` `2026-02-01T23:59:59.999Z`, the "As of" heading and the returned facts show, and after clearing the full list shows again

### Requirement: MEM-26 Record pages show the facts panel
The contact and company detail views SHALL render the `FactsPanel` for the open record, using the facts client that Root passes through the contacts and companies pages (the real client by default).

#### Scenario: MEM-26 contact and company detail views show their facts
- **GIVEN** a contact and a company detail view with a fake facts client
- **WHEN** each is opened
- **THEN** the client is called with that record's table and id and the panel's facts show, and a facts client given to Root reaches both detail views
