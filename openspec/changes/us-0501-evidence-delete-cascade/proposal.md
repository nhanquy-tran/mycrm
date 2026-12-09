Story: US-0501
Feature: F-05
Implements #96
Depends on: #64, #57, #58
Touches: evidence, packages/db/migrations

# Deleting a record deletes its evidence rows and source quotes

## Why

US-0501: evidence rows hold source quotes taken from mail, which is personal data. The ledger (#64) is append-only for the app role and has no foreign key to the record, so deleting a contact, company, deal, task or note leaves its quotes behind. This must be fixed before captured mail writes real quotes (#76). Raised by the architect on spec PR #90; order agreed on spec PR #92: #57, then #58, then this change.

## What changes

- One migration `packages/db/migrations/NNNN_evidence_delete_cascade.sql` (`NNNN` = the next free number on main) adds the `security definer` trigger function `evidence_delete_for_record()` (`search_path = ''`, owner: evidence) and an `after delete` row trigger that calls it on `contacts`, `companies` (#57), `deals`, `tasks` and `notes` (#58).
- When a row of one of those tables is deleted, directly or through a foreign-key cascade (a deal, contact or company delete cascades its tasks and notes, #58), the same transaction deletes that record's `field_values` rows (matched on workspace, `record_table` and `record_id`). The existing ADR-0010 audit trigger on `field_values` records each deleted row, with the record delete's actor.
- The function refuses to run (SQLSTATE 42501) unless its owner bypasses RLS, so a hosting change cannot turn the delete into a silent no-op.
- `mycrm_app` still has no delete grant or policy on `field_values`; only the trigger function deletes.

## Out of scope

- `pipeline_stages`: configuration, not a record; no evidence targets it.
- Widening `RECORD_TABLES` (which `record_table` values the evidence store accepts): unchanged here; the trigger covers deals, tasks and notes ahead of evidence being written for them.
- Existing orphan rows (none exist: nothing writes evidence before capture #76).
- Duplicate merge (US-0402) moving evidence before deleting a loser; person-edit history (US-0502); a general GDPR export or erasure tool (`later` in the feature map).
- Any API route, UI or store function; the records routes are unchanged.

## Impact

- New: `packages/db/migrations/NNNN_evidence_delete_cascade.sql`, `apps/api/src/capabilities/evidence/evidence-delete.db.test.ts`.
- Changed: `docs/platform-notes.md` (one line on the owner check). No new dependency, no shared index edit.
