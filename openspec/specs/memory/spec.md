# memory Specification

## Purpose
Living memory keeps facts about people, companies and deals with the time they were true (ADR-0006). Facts are appended, a contradicting fact retires the old one, and the store can answer what was true on a given date.

## Requirements

### Requirement: MEM-01 Facts table with forced RLS, append-only grants and audit
The database SHALL have a `facts` table owned by `memory` with `workspace_id`, forced RLS on the `app.workspace_id` policy, the ADR-0010 audit trigger, a partial unique index allowing one active (`retired_at is null`) fact per workspace, subject type, subject and predicate, and a check that a fact with source `ai` has an `evidence_id`; `mycrm_app` MUST have only select, insert and update of `valid_to` and `retired_at`, and no delete grant.

#### Scenario: MEM-01 migration creates the table with forced RLS, column grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads the catalog and, as `mycrm_app`, tries to update `object` and to delete a fact
- **THEN** RLS is enabled and forced, the audit trigger and the partial unique index exist, an `ai` fact without `evidence_id` violates a check, and both the `object` update and the delete fail with SQLSTATE 42501

### Requirement: MEM-02 Asserting a fact validates its input and stores it with its source
`assertFact` SHALL trim and lower-case the predicate, trim the object, require a non-empty predicate and object, require an existing subject of type `contacts`, `companies` or `deals` in the workspace, require for source `ai` an evidence row of the same workspace that belongs to the fact's own subject, and store `valid_from` (default now), `recorded_at` and the source.

#### Scenario: MEM-02 a valid fact is stored active with its valid time and source
- **GIVEN** workspace A with contact C and a `field_values` row E for C, and a session as `mycrm_app` with the actor set
- **WHEN** `assertFact` is called for C with predicate `  Job Title `, object ` Buyer `, source `ai` and evidence E, then for C with another predicate, source `person` and no evidence
- **THEN** each returns the stored fact with predicate `job title`, object `Buyer`, `valid_to` and `retired_at` null and `recorded_at` set, and the person fact has no evidence

#### Scenario: MEM-02 invalid input is refused and nothing is written
- **GIVEN** workspace A with contact C
- **WHEN** `assertFact` is called with an empty predicate, a whitespace object, an `ai` fact without evidence, an `ai` fact with evidence of workspace B, an `ai` fact for C citing evidence of another contact D, an unknown subject id, a subject type `tasks`, and a `valid_from` two minutes in the future
- **THEN** each throws its code (`invalid_fact`, `evidence_required` or `subject_not_found`) and the `facts` table has no new row

### Requirement: MEM-03 A contradicting fact retires the old one
Asserting a different object for a subject and predicate that has an active fact SHALL, in one transaction, set the old fact's `valid_to` to the new `valid_from` and `retired_at` to now, and insert the new fact; asserting the same object MUST return the existing fact unchanged; a `valid_from` before the active fact's `valid_from` MUST be refused.

#### Scenario: MEM-03 a different object retires the old fact and nothing is deleted
- **GIVEN** an active fact (C, `stage`, `Lead`)
- **WHEN** `assertFact` is called for (C, `stage`, `Customer`) with `valid_from` later than the first
- **THEN** the `Lead` row still exists with `valid_to` equal to the new `valid_from` and `retired_at` set, the `Customer` row is active, and exactly one active fact exists for C and `stage`

#### Scenario: MEM-03 the same object is idempotent and a backdated fact is refused
- **GIVEN** an active fact (C, `stage`, `Lead`)
- **WHEN** `assertFact` repeats (C, `stage`, `Lead`) and then asserts (C, `stage`, `Won`) with a `valid_from` earlier than the active fact's
- **THEN** the repeat returns the same fact id with outcome `unchanged` and adds no row, and the backdated call throws `valid_from_before_current` and changes nothing

### Requirement: MEM-04 Facts can be queried as of a date
`listFactsAsOf` SHALL return the facts of one subject whose valid interval contains the given date (`valid_from <= date` and `valid_to` null or after the date), including retired ones, ordered by `valid_from` then id, at most 200; an invalid date MUST throw `invalid_as_of`.

#### Scenario: MEM-04 the as-of date picks the fact that was true then
- **GIVEN** (C, `stage`) was `Lead` from 1 Jan, retired on 1 Mar by `Customer`
- **WHEN** `listFactsAsOf` is called for C at 1 Feb, at 1 Apr and at 31 Dec of the year before, and with the date `not-a-date`
- **THEN** the first returns `Lead`, the second `Customer`, the third nothing, and the last throws `invalid_as_of`

### Requirement: MEM-05 A person's fact wins over an AI fact
An `ai` assert that contradicts an active `person` fact SHALL write nothing and return outcome `kept_person`; a `person` assert MUST retire a contradicting `ai` fact.

#### Scenario: MEM-05 AI cannot retire a person fact, a person retires an AI fact
- **GIVEN** an active `person` fact (C, `title`, `Owner`) and an active `ai` fact (C, `phone`, `111`)
- **WHEN** an `ai` assert sends (C, `title`, `CEO`) and a `person` assert sends (C, `phone`, `222`)
- **THEN** the title fact is unchanged with no new row, and the `111` fact is retired and `222` is active with source `person`

### Requirement: MEM-06 Concurrent asserts leave one active fact
The database SHALL allow at most one active fact per workspace, subject and predicate under concurrent asserts, and the store MUST NOT leave two active facts or a retired fact without its successor.

#### Scenario: MEM-06 two concurrent asserts for the same subject and predicate leave one active fact
- **GIVEN** no fact for (C, `stage`)
- **WHEN** two connections call `assertFact` at the same time with different objects
- **THEN** exactly one active fact exists, the other is retired with `valid_to` equal to the later `valid_from`, and no call fails with an unmapped error

### Requirement: MEM-07 Deleting a record deletes its facts, and only that path deletes
Deleting a contact, company or deal SHALL delete every fact of that subject in the same transaction through a `security definer` trigger function with an empty `search_path` that refuses to run (SQLSTATE 42501) when its owner does not bypass RLS; the audit trigger MUST record each deleted fact; no other subject's facts and no other workspace's facts are touched.

#### Scenario: MEM-07 deleting a deal removes its facts only and is audited
- **GIVEN** workspace A with deals D1 and D2 each with facts, and workspace B with a fact for a subject with the same id as D1
- **WHEN** acting as the app role in A the test deletes D1
- **THEN** D1's facts, active and retired, are gone, D2's and B's facts remain, the audit log has a delete row per removed fact with the record delete's actor and no object text, and the function is definer-only with an empty `search_path`

#### Scenario: MEM-07 an owner without RLS bypass makes the record delete fail
- **GIVEN** the function owned by a role without `bypassrls` inside a rolled-back transaction
- **WHEN** a contact with facts is deleted
- **THEN** the delete fails with SQLSTATE 42501 and the contact and its facts remain

### Requirement: MEM-08 Facts are isolated by workspace
Workspace A MUST NOT read, retire or insert facts for workspace B, and a session with no workspace set MUST see no facts and be unable to insert.

#### Scenario: MEM-08 another workspace and no tenant see and change nothing
- **GIVEN** a fact in workspace A
- **WHEN** workspace B calls `listFactsAsOf` for that subject, calls `assertFact` for it, and a session with no `app.workspace_id` selects and inserts
- **THEN** B gets no rows and `subject_not_found`, the no-tenant select returns no rows and its insert fails, and A's fact is unchanged

### Requirement: MEM-09 A failing write leaves memory unchanged
If any step of an assert fails after the old fact was retired, or the audit actor is not set, the transaction MUST roll back so the old fact stays active, and the store SHALL throw `memory_unavailable` without including the fact's object in the error.

#### Scenario: MEM-09 a failure while inserting the new fact keeps the old fact active
- **GIVEN** an active fact (C, `stage`, `Lead`) and a database that fails the insert of the new fact
- **WHEN** `assertFact` is called for (C, `stage`, `Customer`), and again with the failure removed but no audit actor
- **THEN** each throws `memory_unavailable` whose message does not contain `Customer`, and `Lead` is still active with `valid_to` and `retired_at` null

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
