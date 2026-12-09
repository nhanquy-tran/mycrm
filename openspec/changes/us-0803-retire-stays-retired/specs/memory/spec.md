## MODIFIED Requirements

### Requirement: MEM-01 Facts table with forced RLS, append-only grants and audit
The database SHALL have a `facts` table owned by `memory` with `workspace_id`, forced RLS on the `app.workspace_id` policy, the ADR-0010 audit trigger, a partial unique index allowing one active (`retired_at is null`) fact per workspace, subject type, subject and predicate, and a check that an `ai` fact has an `evidence_id`; `mycrm_app` MUST have only select, insert, update of `valid_to`, `retired_at`, `subject_id` (MEM-60) and `retired_by` (MEM-70), and no delete grant.

#### Scenario: MEM-01 migration creates the table with forced RLS, column grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads the catalog and, as `mycrm_app`, tries to update `object` and to delete a fact
- **THEN** RLS is enabled and forced, the audit trigger and the partial unique index exist, an `ai` fact without `evidence_id` violates a check, and both the `object` update and the delete fail with SQLSTATE 42501

## ADDED Requirements

### Requirement: MEM-70 A retired fact records whether a person or the AI retired it
`facts` SHALL have a nullable `retired_by` (`person` or `ai`) that MUST be null unless `retired_at` is set; `mycrm_app` SHALL be able to update it and nothing else new; rows that exist before the migration have null.

#### Scenario: MEM-70 the column, its checks and its grant exist
- **GIVEN** all migrations have run, and an active fact and a retired fact written before the column existed
- **WHEN** the test reads the catalog and, as `mycrm_app`, sets `retired_by` to `person` on the retired fact, to `robot`, and on the active fact, and tries to update `object`
- **THEN** the old rows read null, the first update succeeds, the other two violate a check, and the `object` update fails with SQLSTATE 42501

### Requirement: MEM-71 Every retire records who did it
`retireFact` and an assert that retires the active fact SHALL set `retired_by` in the same statement that sets `retired_at`: `person` for `retireFact` and a `person` assert, `ai` for an `ai` assert; the merge collapse (MEM-62) MUST leave it null.

#### Scenario: MEM-71 person retire and person correction record person, AI replacement records ai
- **GIVEN** active `ai` facts A (C, `stage`, `Lead`), B (C, `phone`, `111`) and D (C, `city`, `Oslo`)
- **WHEN** a member retires A, a member corrects B to `222`, and an `ai` assert replaces D with `Bergen`
- **THEN** A and B have `retired_by` `person`, D has `ai`, and the new rows have null

### Requirement: MEM-72 An AI assert of what a person removed is skipped
An `ai` assert SHALL write nothing and return outcome `skipped_retired` when a fact with the same subject, predicate and trimmed object was retired by a person at or after the assert's evidence time (its `validFrom`, else the evidence row's `created_at`); it MUST NOT create a fact, and MUST NOT block a different object.

#### Scenario: MEM-72 the same fact after a person retire is skipped
- **GIVEN** an `ai` fact (C, `stage`, `Lead`) retired by a member at time T, and an AI assert whose `validFrom` is before T
- **WHEN** `assertFact` is called with source `ai` for (C, `stage`, ` Lead `)
- **THEN** it returns `skipped_retired`, `facts` has no new row and no active fact exists for C and `stage`

#### Scenario: MEM-72 the object a person replaced stays gone but a new object is accepted
- **GIVEN** a member corrected an `ai` fact (C, `title`, `Intern`) to `CEO` and then retired the `CEO` fact, both at or after time T
- **WHEN** `ai` asserts with `validFrom` before T arrive for `Intern`, for `CEO` and for `Founder`
- **THEN** `Intern` and `CEO` return `skipped_retired` with no row, and `Founder` is created active

### Requirement: MEM-73 Newer evidence overrides a person's retire
An `ai` assert whose evidence time is later than the person's `retired_at` SHALL be stored as for any other assert; an equal time MUST be skipped.

#### Scenario: MEM-73 evidence after the retire creates the fact, evidence at the same instant does not
- **GIVEN** an `ai` fact (C, `stage`, `Lead`) retired by a member at T
- **WHEN** an `ai` assert for `Lead` has `validFrom` equal to T, then one has `validFrom` one second after T
- **THEN** the first returns `skipped_retired`, the second returns `created` with source `ai`, and the earlier retired row still exists

### Requirement: MEM-74 Only a person's retire blocks
A fact retired by the AI, by a merge collapse or before the migration (`retired_by` null) MUST NOT cause a skip, and a `person` assert MUST NOT be skipped.

#### Scenario: MEM-74 AI-retired and legacy-retired rows do not block
- **GIVEN** retired rows (C, `city`, `Oslo`) with `retired_by` `ai`, (C, `phone`, `111`) with null, and (C, `stage`, `Lead`) retired by a person
- **WHEN** `ai` asserts dated before each retire arrive for `Oslo` and `111`, and a `person` assert arrives for `Lead`
- **THEN** `Oslo` and `111` are created and the `Lead` person assert is created active with source `person`

### Requirement: MEM-75 Extraction counts skipped facts and stores nothing for them
`extractMailFacts` SHALL check `personRetiredSince` before writing evidence, skip a fact a person retired, report the number as `skippedRetired` without mail text, and write no `field_values` or `facts` row for it; other kept facts of the same mail MUST still be written.

#### Scenario: MEM-75 a mail that restates a retired fact leaves no trace of it
- **GIVEN** a member retired (C, `stage`, `Lead`) after the mail's received time, and the fake provider returns facts `stage` = `Lead` and `city` = `Oslo` for that mail
- **WHEN** `extractMailFacts` runs
- **THEN** the result has `skippedRetired` 1, the `city` fact and its evidence are stored, and there is no `field_values` row with field `fact:stage` and no new `stage` fact

### Requirement: MEM-76 A person's retire and an AI assert serialize
`retireFact` SHALL take the advisory lock on workspace, subject and predicate before retiring, so a concurrent AI assert either runs first (and the retire then retires what it wrote) or sees the retire and is skipped.

#### Scenario: MEM-76 a retire that takes the lock first makes the concurrent AI assert skip
- **GIVEN** an active `ai` fact (C, `stage`, `Lead`) and an `ai` assert of `Lead` with `validFrom` before the retire
- **WHEN** a member retires the fact and the AI assert runs at the same time, with the retire forced to take the lock first
- **THEN** the AI assert returns `skipped_retired` and no active fact exists for C and `stage`

### Requirement: MEM-77 A failing or foreign check blocks nothing and leaks nothing
If the block lookup or the insert fails, the assert MUST throw `memory_unavailable` and write nothing; a retire in another workspace MUST NOT cause a skip, and a session with no tenant sees no retired rows.

#### Scenario: MEM-77 a database failure writes nothing and another workspace does not block
- **GIVEN** (C, `stage`, `Lead`) retired by a person in workspace A, the same text on contact C2 in workspace B, and a store whose lookup fails once
- **WHEN** an `ai` assert in A runs with the failing lookup, then an `ai` assert in B for `Lead` runs, then a no-tenant session reads retired facts
- **THEN** the first throws `memory_unavailable` with no row written, the second returns `created`, and the third sees no rows
