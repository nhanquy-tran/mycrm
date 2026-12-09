Story: US-0502
Feature: F-05
Implements #65
Depends on: #64, #96
Touches: evidence, packages/db/migrations

# Field locks: a person's edit wins and stays over later AI writes

## Why

US-0502: when a member fixes a value, the AI must never overwrite it, even when new mail arrives (ADR-0004: a person's edit always wins until a person changes it). The ledger from #64 holds AI values only, so nothing records a person's edit or decides which value wins. This change adds the person-edit record and the winning-value read.

## What changes

- Migration `packages/db/migrations/NNNN_person_edits.sql`: table `person_edits` (owner: evidence), append-only, forced RLS, ADR-0010 audit trigger. One row per person edit of a record field `(record_table, record_id, field)`, with the new value (null clears the field), the editor (set to null if that user is later deleted; the edit and its lock stay) and the time.
- The same migration extends `evidence_delete_for_record()` from #96 with `create or replace` so deleting a record (contact, company, deal, task or note, the tables #96's trigger covers) also deletes its `person_edits` rows, audited, in the same transaction.
- `recordPersonEdit` on the evidence store (`pgEvidenceStore`) writes one person edit. `getWinningValue` returns the value that wins for a field: the latest person edit if any exists, else the latest AI value from `field_values`, else none. A field with a person edit is locked: later AI values are still appended by `insertValue` (history stays complete) but never win.
- No HTTP routes, no UI, no change to `field_values`.

## Out of scope

- Routes or pages for editing, and the role check (viewer cannot edit) that guards them: the route item that calls `recordPersonEdit` does it.
- Full history view (US-0503) and the low-confidence review inbox (US-0504).
- Unlocking: a person edit is replaced only by another person edit; there is no "release lock" action.
- Writing the winning value into record columns: records (US-0601) read it later.

## Impact

- New: `packages/db/migrations/NNNN_person_edits.sql`.
- Changed: `apps/api/src/capabilities/evidence/` (store, index exports); `evidence_delete_for_record()` (replaced, not a new function). No `app.ts` or shared index edit.
- Order: builds after #64 (ledger) and #96 (record-delete trigger), so this migration can replace #96's function. #67 (review queue) also replaces that function: this change and #67 build one after the other, never in parallel, and whichever builds second rebases on the first's migration and keeps its delete.
