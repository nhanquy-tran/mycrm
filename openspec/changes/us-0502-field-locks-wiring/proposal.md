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
- Evidence also exports `evidenceTx(client)`, the insert, person-edit and winner calls on a caller's transaction client, so records can run them in the same transaction as a column write.
- `PATCH /records/contacts/:id`, `/records/companies/:id` and `/records/deals/:id` record one person edit per field in the body, and `POST` on the same three tables one per non-null field, in the same transaction as the row write.
- Records exports `applyAiValue`, the only way an AI value reaches a record column: it appends the evidence value, then writes the column only if the field has no person edit. It runs in its own transaction or on a caller's transaction client.

## Out of scope

- Any caller of `applyAiValue` (#76 and later items); no AI writes are added here.
- Tasks and notes (not in the issue); unlocking a field; a history view (US-0503); UI.
- No migration and no new table.

## Impact

- Changed: `apps/api/src/capabilities/evidence/` (store, index), `apps/api/src/capabilities/records/` (routes, new `ai-value.ts`, index).
- Order: the build is blocked until #58 merges (build PR #123: the deals table, its routes and `readFields` in `records/helpers.ts`); it also builds after #65 (store) and #57, and before #76. #96 is unaffected: no trigger or function changes.
- #76 (spec PR #117): must call `applyAiValue` with its transaction client and `admitted: true` instead of its own evidence writer export and winner read (design, Contracts), with a task to switch the marker to the admission call when US-0701 lands.
- US-0701 (admission function): replaces the `admitted` marker with the admission call (design, Admission).
- #67 (`us-0504-review-queue`): its EVD-43 scenario uses `deals` as the rejected `record_table`; with `deals` in `RECORD_TABLES` it must use `tasks` instead (never a record table in this change). If #67 is built first, this change's builder swaps that one test input from `deals` to `tasks`, keeping the assertion.
