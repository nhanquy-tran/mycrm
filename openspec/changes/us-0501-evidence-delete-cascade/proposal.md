Story: US-0501
Feature: F-05
Implements #96
Depends on: #64, #57
Touches: evidence, packages/db/migrations

# Deleting a record deletes its evidence rows and source quotes

## Why

US-0501: evidence rows hold source quotes taken from mail, which is personal data. The ledger (#64) is append-only for the app role and has no foreign key to the record, so deleting a contact or company leaves its quotes behind. This must be fixed before captured mail writes real quotes (#76). Raised by the architect on spec PR #90.

## What changes

- One migration `packages/db/migrations/NNNN_evidence_delete_cascade.sql` (`NNNN` = the next free number on main) adds the `security definer` trigger function `evidence_delete_for_record()` (`search_path = ''`, owner: evidence) and an `after delete` row trigger on `contacts` and `companies` that calls it.
- When a contact or company row is deleted, the same transaction deletes that record's `field_values` rows (matched on workspace, `record_table` and `record_id`). The existing ADR-0010 audit trigger on `field_values` records each deleted row, with the record delete's actor.
- `mycrm_app` still has no delete grant or policy on `field_values`; only the trigger function deletes.

## Out of scope

- Deals: no `deals` table exists yet. The change that creates it attaches the same trigger (named in the design).
- Existing orphan rows (none exist: nothing writes evidence before capture #76).
- Person-edit history (US-0502) and a general GDPR export or erasure tool (`later` in the feature map).
- Any API route, UI or store function; the records routes are unchanged.

## Impact

- New: `packages/db/migrations/NNNN_evidence_delete_cascade.sql`, `apps/api/src/capabilities/evidence/evidence-delete.db.test.ts`.
- Changed: nothing else. No new dependency, no shared index edit.
