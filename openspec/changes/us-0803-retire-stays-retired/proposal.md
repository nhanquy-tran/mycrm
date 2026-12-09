Depends on: #176, #174
Touches: memory, apps/api/src/capabilities/memory/store.ts, apps/api/src/capabilities/memory/extract.ts

# A person's retire stays authoritative against AI extraction

Story: US-0803
Feature: F-08
Requirement IDs: MEM-70..79
Implements #254

## Why

#176 lets a member correct or retire a fact and noted that a retire is not durable: the next extracted mail asserts the same fact again and `assertFact` creates it, because no active fact is left to outrank. ADR-0006 gives a person's correction the highest trust, so an AI assert of what a person removed must be skipped unless the evidence is newer than the person's action.

## What changes

- Migration: `facts.retired_by` (`person` or `ai`, null for older rows and merge collapses), set whenever a fact is retired by `retireFact` or by an assert; `mycrm_app` gets update on that column.
- `assertFact` (source `ai`): if a fact with the same subject, predicate and object was retired by a person at or after the evidence time, write nothing and return outcome `skipped_retired`. Evidence time is the assert's `validFrom` (the mail's received time) or, without one, the evidence row's `created_at`.
- `retireFact` takes the same advisory lock as `assertFact`, so a retire and an AI assert serialize.
- `extractMailFacts` checks first (`personRetiredSince`, shared with `assertFact`) so a skipped fact writes no evidence row, and counts skips as `skippedRetired` next to its dropped count.

## Out of scope

- Facts retired before this change (`retired_by` null) and merge collapses: they never block.
- A review queue or notice for skipped facts; only a count.
- Blocking a different object after a retire (a new AI object is a new fact).
- Panel buttons (web) and changes to the correction routes' statuses.

## Impact

One migration (new nullable column, grant, check); no new table, dependency or ADR (ADR-0004, 0006, 0010 followed). Built after #176 (retire) and #174 (extraction).
