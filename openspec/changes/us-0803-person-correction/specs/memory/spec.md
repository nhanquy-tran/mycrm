## Purpose

Living memory keeps facts about people, companies and deals with the time they were true (ADR-0006). Facts are appended, a contradicting fact retires the old one, and members can correct or retire a fact, which a person's edit always wins.

## ADDED Requirements

### Requirement: MEM-30 A member can correct an active fact
`POST /facts/:id/correct` with `{ object }` SHALL, for an active fact of the caller's workspace, assert a `person` fact for the same subject and predicate with the trimmed object and the caller as actor, retiring the old fact in the same transaction; the same object MUST answer 200 outcome `unchanged` and write nothing. The new valid-from SHALL be the later of the database clock and the old fact's `valid_from`, so a fact dated up to the store's 60-second future tolerance is still corrected.

#### Scenario: MEM-30 correcting an AI fact retires it and stores a person fact
- **GIVEN** an active `ai` fact (C, `phone`, `111`) with evidence, and a member M
- **WHEN** M posts `{ "object": " 222 " }` to `/facts/<id>/correct`
- **THEN** it answers 200 with a `person` fact `222` and no evidence, the `111` fact has `valid_to` and `retired_at` set and still exists, one active fact exists for C and `phone`, and the audit log shows M as actor of the insert and the update

#### Scenario: MEM-30 correcting a person fact keeps history and the same object changes nothing
- **GIVEN** an active `person` fact (C, `title`, `Owner`)
- **WHEN** a member corrects it to `CEO`, and then posts `CEO` again
- **THEN** the first answers 200 with the `CEO` fact and `Owner` is retired, not deleted; the second answers 200 with outcome `unchanged` and adds no row

#### Scenario: MEM-30 a fact dated in the future is still corrected
- **GIVEN** an active fact (C, `stage`, `Lead`) whose `valid_from` is 30 seconds in the future
- **WHEN** a member corrects it to `Customer`
- **THEN** it answers 200, the `Customer` fact's `valid_from` equals the `Lead` fact's `valid_to`, and neither is before the `Lead` fact's `valid_from`

### Requirement: MEM-31 A member can retire an active fact without a replacement
`POST /facts/:id/retire` SHALL set `valid_to` and `retired_at` of an active fact guarded by `retired_at is null`, insert no row and delete nothing; an already retired fact MUST answer 409 `fact_not_active`.

#### Scenario: MEM-31 retiring a fact leaves no active fact and keeps the row
- **GIVEN** an active `ai` fact (C, `stage`, `Lead`)
- **WHEN** a member retires it
- **THEN** it answers 200 with `retiredAt` and `validTo` set, no active fact exists for C and `stage`, the row still exists, and `listFactsAsOf` after the retire returns nothing for `stage` while an earlier date returns `Lead`

#### Scenario: MEM-31 two concurrent retires change the fact once
- **GIVEN** an active fact F
- **WHEN** two requests retire F at the same time
- **THEN** one answers 200 and the other 409 `fact_not_active`, and F has one `retired_at`

### Requirement: MEM-32 A person's fact outranks AI facts and only a person changes it
An `ai` assert MUST NOT retire a fact created by a member's correction, and a correction by a different member SHALL retire it; a concurrent AI assert and member correction for one subject and predicate SHALL serialize on the subject and predicate, and the correction MUST change only the fact it names: if the correction runs first the person fact stays active and the AI assert returns `kept_person`; if the AI assert runs first the correction MUST answer 409 `fact_not_active` and write nothing.

#### Scenario: MEM-32 a later AI fact does not retire a corrected fact but another person does
- **GIVEN** member M corrected (C, `title`) to `CEO`
- **WHEN** an `ai` assert sends (C, `title`, `Intern`) and then member N corrects it to `Founder`
- **THEN** the AI assert returns `kept_person` with no new row, and N's correction retires M's fact and stores `Founder` with source `person`

#### Scenario: MEM-32 a correction that runs before a concurrent AI assert keeps the person fact
- **GIVEN** an active `ai` fact (C, `phone`, `111`)
- **WHEN** a member correction to `222` and an `ai` assert of `333` run at the same time and the correction takes the lock first
- **THEN** the correction answers 200, the AI assert returns `kept_person` with no new row, and exactly one active fact exists with source `person` and object `222`

#### Scenario: MEM-32 an AI assert that runs before a concurrent correction makes the correction answer 409
- **GIVEN** an active `ai` fact (C, `phone`, `111`)
- **WHEN** an `ai` assert of `333` and a member correction of the `111` fact to `222` run at the same time and the AI assert takes the lock first
- **THEN** the correction answers 409 `fact_not_active` and writes nothing, and exactly one active fact exists with source `ai` and object `333`

### Requirement: MEM-33 Correction routes answer every failure with a status and write nothing
The routes SHALL answer 404 `fact_not_found` for a non-uuid id (before any query), a missing fact or another workspace's fact, 409 `fact_not_active` for a retired fact, 400 `invalid_fact` for a body that is not JSON or whose `object` is missing, not a string, empty after trim or over 1000 characters, 401 without a session and 403 for a viewer; a store refusal `conflict` or `valid_from_before_current` SHALL answer 409 `conflict`.

#### Scenario: MEM-33 each refusal has its status and changes nothing
- **GIVEN** an active fact F in workspace A, a retired fact R, a fact G in workspace B, and members and a viewer of A
- **WHEN** a member posts correct with an empty object, a number object, 1001 characters and invalid JSON, posts correct for R, G and `not-a-uuid`, a viewer posts correct and retire for F, and a request without a session posts retire
- **THEN** the statuses are 400 ×4, 409, 404, 404, 403 ×2 and 401, and `facts` has no new row and no changed row

#### Scenario: MEM-33 store conflicts answer 409 conflict
- **GIVEN** a store that throws `conflict` on one correction and `valid_from_before_current` on another
- **WHEN** a member posts both corrections
- **THEN** each answers 409 `conflict`, not 500 or 503, and the store records no write

### Requirement: MEM-34 A failing correction leaves the old fact active and leaks no text
If the database fails or the actor is not set while correcting or retiring, the transaction MUST roll back so the old fact stays active, and the route SHALL answer 503 `unavailable` with a body that does not contain the object; another workspace or a session with no tenant MUST NOT correct or retire a fact.

#### Scenario: MEM-34 a database failure answers 503 and the fact stays active
- **GIVEN** an active fact (C, `stage`, `Lead`) and a store whose insert of the new fact fails
- **WHEN** a member corrects it to `Customer`
- **THEN** the route answers 503 `unavailable`, the body does not contain `Customer`, and `Lead` is still active with `valid_to` and `retired_at` null

#### Scenario: MEM-34 another workspace and no tenant cannot correct or retire
- **GIVEN** an active fact F in workspace A
- **WHEN** a member of workspace B corrects and retires F, and a session with no `app.workspace_id` runs the same store calls
- **THEN** each fails with `fact_not_found` and F is unchanged
