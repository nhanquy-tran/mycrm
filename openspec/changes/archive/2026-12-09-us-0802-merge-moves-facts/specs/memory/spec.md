## Purpose

Living memory keeps facts about people, companies and deals with the time they were true (ADR-0006). Facts are appended, a contradicting fact retires the old one, and the store can answer what was true on a given date.

## ADDED Requirements

### Requirement: MEM-60 The app role may re-point a fact's subject and nothing more
A migration SHALL grant `mycrm_app` `update (subject_id)` on `facts`; `workspace_id`, `subject_type`, `predicate`, `object`, `source` and `evidence_id` MUST stay without an update grant, there MUST be no delete grant, and the workspace update policy MUST still refuse moving a fact into another workspace.

#### Scenario: MEM-60 the subject_id grant is the only new write right
- **GIVEN** all migrations have run and a fact in workspace A
- **WHEN** the test, as `mycrm_app` in A, updates the fact's `subject_id`, then tries to update `workspace_id`, `object`, `source` and `evidence_id`, and to delete the fact
- **THEN** the `subject_id` update succeeds and writes an audit row without the object text, and each other update and the delete fail with SQLSTATE 42501
- Test file: `apps/api/src/capabilities/memory/move.db.test.ts`

### Requirement: MEM-61 Accepting a merge moves the removed contact's person facts
Accepting a merge suggestion SHALL, in the merge transaction and before the removed contact is deleted, re-point every `person` fact of the removed contact, active and retired, to the kept contact without changing predicate, object, source, valid time or `recorded_at`; `ai` facts of the removed contact MUST be deleted with it and the kept contact's facts MUST NOT change except by MEM-62.

#### Scenario: MEM-61 person facts move, AI facts go with the removed contact
- **GIVEN** a pending suggestion for K (older) and D, where D has a current `person` fact (`hobby`, `Sailing`), a retired `person` fact (`title`, `Intern`), and a current `ai` fact (`phone`, `111`) citing D's evidence, and K has a current `ai` fact (`city`, `Oslo`) citing K's evidence
- **WHEN** a member accepts the suggestion
- **THEN** the answer is 200, both `person` facts have subject K with their original ids, valid times and `recorded_at`, no fact has subject D, the `phone` fact and D's evidence are gone, K's `city` fact is unchanged, and the audit log has an update row per moved fact with the member as actor
- Test file: `apps/api/src/capabilities/entity-resolution/merge-facts.test.ts`

### Requirement: MEM-62 Duplicate current facts collapse by retiring one
When both contacts have a current fact for one predicate, the move SHALL retire one before re-pointing: the kept contact's fact if it is `ai`, otherwise the older by `valid_from`, `recorded_at`, then id; the loser's `valid_to` is the later of its own and the winner's `valid_from` and `retired_at` is now. Nothing is deleted and one current fact per predicate remains.

#### Scenario: MEM-62 the newer of two person facts stays current
- **GIVEN** K has a current `person` fact (`title`, `CEO`) from 1 Jan and D a current `person` fact (`title`, `Founder`) from 1 Mar
- **WHEN** the merge is accepted, and in a second fixture with the dates swapped
- **THEN** in the first, `Founder` is current on K and `CEO` is retired with `valid_to` 1 Mar; in the second, `CEO` stays current and `Founder` is on K retired with `valid_to` 1 Mar; each time both rows exist and exactly one `title` fact on K is current
- Test file: `apps/api/src/capabilities/memory/move.db.test.ts`

#### Scenario: MEM-62 a moved person fact retires the kept contact's newer AI fact
- **GIVEN** K has a current `ai` fact (`title`, `CTO`) from 1 Mar and D a current `person` fact (`title`, `Owner`) from 1 Jan
- **WHEN** the merge is accepted
- **THEN** `Owner` is current on K, `CTO` is retired with `valid_to` equal to its own `valid_from`, and the `CTO` row and its evidence still exist
- Test file: `apps/api/src/capabilities/memory/move.db.test.ts`

#### Scenario: MEM-62 equal objects leave one current fact and keep both rows
- **GIVEN** K and D each have a current `person` fact (`city`, `Oslo`), K's from 1 Jan and D's from 1 Feb
- **WHEN** the merge is accepted
- **THEN** both rows are on K, D's is current and K's is retired with `valid_to` 1 Feb, and no `person` fact was deleted
- Test file: `apps/api/src/capabilities/memory/move.db.test.ts`

### Requirement: MEM-63 Moved history answers as-of queries on the kept contact
After a merge, `listFactsAsOf` for the kept contact SHALL return the moved person facts whose valid interval contains the date, together with the kept contact's own facts.

#### Scenario: MEM-63 an as-of query on K returns D's moved history
- **GIVEN** D had `stage` `Lead` from 1 Jan retired on 1 Mar by `Customer` (both `person`), K has no `stage` fact, and the merge is accepted
- **WHEN** `listFactsAsOf` is called for K at 1 Feb and at 1 Apr
- **THEN** the first returns `Lead` and the second `Customer`
- Test file: `apps/api/src/capabilities/memory/move.db.test.ts`

### Requirement: MEM-64 The move refuses bad input and writes nothing
`moveContactFacts` SHALL refuse equal ids or a non-uuid id with `invalid_fact`, and a contact that does not exist in the workspace with `subject_not_found`, and MUST write nothing in either case.

#### Scenario: MEM-64 same ids, a bad id and an unknown contact change nothing
- **GIVEN** contact K with a `person` fact
- **WHEN** `moveContactFacts` is called with K as both ids, with `not-a-uuid`, and from K to a random uuid
- **THEN** the calls throw `invalid_fact`, `invalid_fact` and `subject_not_found`, and K's fact is unchanged
- Test file: `apps/api/src/capabilities/memory/move.db.test.ts`

### Requirement: MEM-65 A concurrent assert never leaves two current facts or a lost fact
An assert on either contact running during a merge SHALL complete before or after the merge, or fail with `conflict` or `subject_not_found`; afterwards each predicate of the kept contact MUST have at most one current fact, no `person` fact of the removed contact MUST be lost, and no deadlock error MUST occur.

#### Scenario: MEM-65 a merge and asserts on both contacts run at once
- **GIVEN** a pending suggestion for K and D, D with a current `person` fact (`stage`, `Lead`)
- **WHEN** the accept, a `person` assert of (K, `stage`, `Won`) and a `person` assert of (D, `title`, `Buyer`) run concurrently
- **THEN** the accept answers 200, no call fails with SQLSTATE 40P01, K has exactly one current `stage` fact and both `stage` rows exist, and the D assert either moved with D (it is on K) or answered `subject_not_found`
- Test file: `apps/api/src/capabilities/entity-resolution/merge-facts.test.ts`

### Requirement: MEM-66 A failing move leaves no half merge
If the move fails, the accept SHALL answer 503 with the transaction rolled back: the suggestion stays pending, both contacts and all their facts are unchanged, and the error MUST NOT contain a fact's object.

#### Scenario: MEM-66 a failure while re-pointing rolls the merge back
- **GIVEN** a pending suggestion where D has a current `person` fact (`title`, `Founder`) and K has a current `person` fact (`title`, `CEO`), and a pool whose `facts` update of `subject_id` is made to fail after the retire
- **WHEN** a member accepts the suggestion
- **THEN** the answer is 503 `unavailable` without `Founder` in the body, the suggestion is pending, D exists with its fact, and `CEO` is still current on K
- Test file: `apps/api/src/capabilities/entity-resolution/merge-facts.test.ts`

### Requirement: MEM-67 The move stays inside the workspace
The move SHALL only see and change facts and contacts of the caller's workspace; a session with no workspace set MUST move nothing.

#### Scenario: MEM-67 another workspace and no tenant move nothing
- **GIVEN** contacts K and D with facts in workspace A, and a fact in workspace B whose subject has D's id
- **WHEN** workspace B calls `moveContactFacts` from D to K, a session with no workspace set calls it, and then A accepts the merge
- **THEN** B's and the no-tenant calls throw `subject_not_found` and change nothing, and after A's merge B's fact still has subject D and is unchanged
- Test file: `apps/api/src/capabilities/memory/move.db.test.ts`

## MODIFIED Requirements

### Requirement: MEM-01 Facts table with forced RLS, append-only grants and audit
The database SHALL have a `facts` table owned by `memory` with `workspace_id`, forced RLS on the `app.workspace_id` policy, the ADR-0010 audit trigger, a partial unique index allowing one active (`retired_at is null`) fact per workspace, subject type, subject and predicate, and a check that a fact with source `ai` has an `evidence_id`; `mycrm_app` MUST have only select, insert, update of `valid_to` and `retired_at`, and update of `subject_id` (MEM-60), and no delete grant.

#### Scenario: MEM-01 migration creates the table with forced RLS, column grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads the catalog and, as `mycrm_app`, tries to update `object` and to delete a fact
- **THEN** RLS is enabled and forced, the audit trigger and the partial unique index exist, an `ai` fact without `evidence_id` violates a check, and both the `object` update and the delete fail with SQLSTATE 42501
