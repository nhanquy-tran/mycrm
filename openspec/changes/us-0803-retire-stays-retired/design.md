# Design: a person's retire stays authoritative

## Decisions a builder could get wrong

- **Who retired it is stored, not guessed.** A retired row with no successor is not proof of a person's retire. `retired_by` is set in the same `update ... where retired_at is null` that sets `retired_at`: `person` from `retireFact` and from an assert with source `person`, `ai` from an assert with source `ai`. The merge collapse (MEM-62) leaves it null, so a merge never blocks extraction.
- **Block rule** (inside `assertInTx`, after the unchanged and `kept_person` checks, before the retire and insert): an `ai` assert is skipped when a row exists with the same workspace, subject, predicate and trimmed object, `retired_by = 'person'` and `retired_at >= evidence time`. Equal times block (a person's action wins a tie). Different objects are never blocked. Person asserts are never blocked. An active person fact for another object still gives `kept_person` (MEM-05), checked first.
- **Evidence time** is the assert's `validFrom` if given (extraction passes the mail's received time, clamped to now), else the evidence row's `created_at`. Old mail cannot revive a fact after a person retired it; a newer mail that says it again can.
- **Skip before evidence.** `extractMailFacts` calls `personRetiredSince` (the same query `assertFact` uses) before inserting evidence, so a skipped fact stores no `field_values` row. A race that slips past it leaves one unreferenced evidence row, which is harmless (reused by `findValue`, deleted with the contact). The approval handler of #174 goes through `assertFact`, so an approved proposal of a retired fact is skipped too and the proposal still ends.
- **Counted, not stored.** `skippedRetired` is added to the extraction result and report line next to the dropped count; no text in it. `skipped_retired` is a new `AssertOutcome`; other callers of `assertFact` treat it like `kept_person` (nothing written).
- **Serialization.** `retireFact` first takes the advisory lock on workspace, subject and predicate, then retires `where id = $1 and retired_at is null`. An AI assert that waited then sees the retire.
- **Fail closed.** If the block lookup fails the assert throws `memory_unavailable` and writes nothing. No route or status changes; the retire and correct routes keep MEM-33's answers.

## Access

- Read: any member via `facts_select`; the lookup runs as `mycrm_app` under the workspace.
- Write: unchanged routes and the system extractor; `retired_by` is written only by the memory store inside a retire.
- Filter: `workspace_id` by RLS plus subject, predicate and object.
- Volume: one indexed lookup per kept fact (`facts_subject_time`), at most 5 per mail.
- Access columns: none. `retired_by` decides no access; a check ties it to `retired_at`.

## Data model

`facts` (owner `memory`) gains `retired_by text check (retired_by in ('person','ai'))` and a check that it is null unless `retired_at` is set. `grant update (retired_by)` to `mycrm_app`; workspace_id, RLS, audit trigger (ADR-0010) and the isolation fixture are unchanged. Existing rows get null. Retention follows the fact. The migration takes the next free number when built.

## Contracts

`AssertOutcome` gains `skipped_retired`; `FactView` is unchanged. The extraction result gains `skippedRetired`. No shared type, device API or extension impact.

## Failure modes

- Database error in the lookup, retire or insert: transaction rolls back, `memory_unavailable`, nothing written.
- Actor not set: `memory_unavailable` (MEM-09).
- Another workspace or no tenant: the lookup sees no rows, so nothing is blocked or leaked.

## Alternatives

- Infer a person retire from the audit log actor: needs a read of a log table owned elsewhere; rejected for a column.
- Block every AI assert for a subject and predicate after a retire: stops genuinely new facts; rejected.

## ADR impact

Follows ADR-0004 (a person's edit wins), ADR-0006 (nothing deleted, bi-temporal), ADR-0010. No new or changed ADR.

## Order against other changes

Builds after #176 (`retireFact`) and #174 (`extract.ts`), both in `Depends on`. MODIFIES MEM-01 (grant list); no other open change restates it.
