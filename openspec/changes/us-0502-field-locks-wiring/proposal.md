Story: US-0502
Feature: F-05
Implements #118
Depends on: #65, #57, #58
Touches: evidence, records

# Wire field locks into the records API

## Why

#65 stores person edits and decides the winning value, but nothing calls it. Until the records API records a person's edit and AI writes respect it, a later AI write can overwrite what a member typed (ADR-0004). This must land before any item writes AI values to record columns (#76). The lead also decided (spec PR #102) that the evidence capability keeps one field allow-list per record table so value history (#66) cannot come back empty from a mismatched field key.

## What changes

- Evidence exports `RECORD_FIELDS`: per record table (`contacts`, `companies`, `deals`), the allowed fields keyed by view property name (`firstName`, not `first_name`). `RECORD_TABLES` gains `deals`.
- `insertValue` (#64) and `recordPersonEdit` (#65) reject any field outside the table's list with a clear error, before any query.
- Evidence also exports transaction forms of the insert, person-edit and winner calls, so the records capability can run them in the same transaction as a column write.
- `PATCH /records/contacts/:id`, `/records/companies/:id` and `/records/deals/:id` record one person edit per field in the body, in the same transaction as the column update.
- Records exports `applyAiValue`, the only way an AI value reaches a record column: it appends the evidence value, then writes the column only if the field has no person edit.

## Out of scope

- Any caller of `applyAiValue` (#76 and later items); no AI writes are added here.
- Tasks and notes (not in the issue); unlocking a field; a history view (US-0503); UI.
- No migration and no new table.

## Impact

- Changed: `apps/api/src/capabilities/evidence/` (store, index), `apps/api/src/capabilities/records/` (routes, new `ai-value.ts`, index).
- Order: builds after #65 (store), #57 and #58 (routes). #96 and #67 are unaffected: no trigger or function changes.
