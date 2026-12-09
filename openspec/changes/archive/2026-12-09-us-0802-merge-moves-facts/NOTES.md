# Notes

## Docs to update

- None in `docs/` for this change.

## Summary

- Migration `0034_memory_facts_move.sql`: `grant update (subject_id)` on `facts`.
- `memory/move.ts` implements `moveContactFacts` (wired into `memoryTx`); the accept route calls it after marking the suggestion accepted and before `mergeContacts`.
- Verified by `memory/move.db.test.ts` (MEM-60, 62, 63, 64, 67) and `entity-resolution/merge-facts.test.ts` (MEM-61, 65, 66).

## On archive

- `openspec/specs/memory/spec.md` MEM-01 (from us-0801): the `mycrm_app` grant list gains `update (subject_id)` (MEM-60). Done (MODIFIED in the delta).
- `docs/product/feature-map.yml`: US-0802 status once built (completion review adds it).
