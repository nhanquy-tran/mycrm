Depends on: #173, #75
Touches: memory, entity-resolution, apps/api/src/capabilities/entity-resolution/merge-routes.ts, packages/db/migrations

# A contact merge moves the removed contact's facts to the kept contact

Implements #199
Story: US-0802
Feature: F-08
Requirement IDs: MEM-60..69 (this change uses MEM-60..67)

## Why

Accepting a merge suggestion (#75, change us-0402-merge-suggestions) deletes the removed contact, and the facts store (#173, change us-0801-facts-store) deletes every fact of a deleted record. Without this item a merge would silently drop what a person told us about the removed contact, which breaks ADR-0006 (nothing is lost). It must land before the first fact writer (#174, #176).

## What changes

- `memory` exports `moveContactFacts(fromId, toId)` on its in-transaction store (the memoryTx helper of us-0801). In the caller's transaction it re-points every `person` fact of the removed contact (active and retired) to the kept contact. Where both contacts have a current fact for one predicate, the losing fact is retired first (rules in design.md), so one current fact per predicate remains and nothing is deleted.
- `ai` facts of the removed contact are not moved: they are deleted with the contact and its evidence, exactly as for a record delete (ADR-0004, ENT-35 unchanged). Extraction (#174) re-derives the kept contact's AI facts later from the mail items, which remain.
- The accept path in `apps/api/src/capabilities/entity-resolution/merge-routes.ts` calls the export after the suggestion is marked accepted and before the records merge deletes the removed contact. A failure rolls back the whole merge (ENT-39 path, 503).
- One migration `packages/db/migrations/NNNN_memory_facts_move.sql` (next free number on main) adds the column grant `update (subject_id)` on `facts` to `mycrm_app`, which the us-0801 grants do not allow.

## Out of scope

- Moving or copying evidence (`field_values`) and moving `ai` facts; changing ENT-35.
- Company or deal merges (only contacts merge today).
- New routes, UI or admission changes; the merge is already admitted by the accept route.
- Re-running extraction after a merge (#174 owns extraction).

## Impact

- New: the migration, `apps/api/src/capabilities/memory/move.ts` (plus export in the memory `index.ts`), tests `apps/api/src/capabilities/memory/move.db.test.ts` and `apps/api/src/capabilities/entity-resolution/merge-facts.test.ts`.
- Changed: `apps/api/src/capabilities/entity-resolution/merge-routes.ts` (one call in accept).
- No new dependency, table, shared type or ADR.
