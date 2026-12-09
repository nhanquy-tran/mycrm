Story: US-0501
Feature: F-05
Implements #64
Depends on: #57
Touches: evidence, packages/db/migrations

# Evidence ledger: every AI-written value stores its evidence

## Why

US-0501: every AI-written value must carry its source quote, model, time and confidence, so a member can check any value in one click. Nothing in the code can store an AI-written value with evidence yet, so capture and entity resolution have nowhere to write values that can be trusted or questioned. This change delivers the ledger table and the store that writes and reads evidence-backed values.

## What changes

- New capability `evidence` with migration `packages/db/migrations/NNNN_field_values.sql`: table `field_values` (owner: evidence), one row per value written to a record field, holding the source object, quote, model, task, time and confidence, with forced RLS and the ADR-0010 audit trigger.
- The database refuses a value without complete evidence: `quote`, `model`, `task`, `confidence`, `source_type` and `source_id` are `not null`, `confidence` is between 0 and 1, and `source_type` is one of `message`, `event`, `transcript`, `note`.
- `pgEvidenceStore(pool)` exposing `insertValue` (write one evidence-backed value; fail closed when evidence is missing) and `listValues` (read one record field's values, newest first).
- Depends on #57: a value targets a record as `(record_table, record_id, field)`, and the records tables exist once #57 is merged. No HTTP routes and no UI in this change.

## Out of scope

- The "why?" popover and any web page that reads evidence (a later F-06 view item).
- Person edits winning over AI (US-0502), full value history views (US-0503) and low-confidence routing to review (US-0504).
- Any AI task that writes values (capture US-0304, entity resolution F-04): those call this store later.

## Impact

- New: `packages/db/migrations/NNNN_field_values.sql`, `apps/api/src/capabilities/evidence/`.
- Changed: nothing outside the new capability; no `app.ts` wiring and no shared index edit.
