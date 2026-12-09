Story: US-0401
Feature: F-04
Implements #76
Depends on: #69, #73, #64, #96, #118
Touches: entity-resolution, evidence

# Released mail becomes contacts and companies, each value with evidence

## Why

US-0401: captured mail must turn into people and companies without a member cleaning up, and ADR-0004 says no value is written without evidence. The resolver (#73) creates the records but writes no evidence, and nothing yet connects a released capture item (#69) to it. This change joins them: one call takes a released item, resolves the sender and writes the records and their evidence in one transaction.

## What changes

- `resolveParticipant` (#73) also returns `written`: one entry per value it newly wrote (`recordTable`, `recordId`, `field`, `value`, `quote`), where `quote` is the exact sender string or signature line the value came from. It also accepts an optional `onWritten(client, written)` hook that runs inside its transaction. `field` is the view property name from the evidence capability's field allow-list (#118), for example `title`, not a column name.
- Every value the resolver would write to a record column goes through the field lock (#65, wired by #118): it reads the field with `getWinningValue` on its transaction client and writes the value, and lists it in `written`, only if no person edit wins for that field. A field a person cleared stays empty.
- `evidenceWriter(client)` exported from `apps/api/src/capabilities/evidence/index.ts`: inserts a `field_values` row on a caller's transaction client, with the same checks as `insertValue`.
- `captureReader(client)` exported from `apps/api/src/capabilities/capture/index.ts`: reads one item by id on a caller's client.
- `resolveReleasedItem(pool, { workspaceId, itemId })` in entity-resolution: reads a `released` item, resolves its sender (signature text = snippet), and in the same transaction writes one evidence row per written value (`source_type` `message`, `source_id` the item's provider message id, `model` `rules`, `task` `resolve-participant`, confidence 1 for the sender address, 0.8 for a signature line).
- No migration and no new table.

## Out of scope

- Calling `resolveReleasedItem` from the worker or from the capture queue code (US-0304 wires the loop); no route and no UI.
- The review queue for low-confidence values (#67): every value written here is at or above 0.75.
- Backfill: contacts and companies the resolver created before this change (through #73's callers) get no evidence, and records it reuses get none either; only values written from now on have evidence.
- Merge suggestions (US-0402), person-edit history (US-0502), display names and full signatures (the queue stores only sender, subject and snippet).

## Impact

- New: the file captured.ts in `apps/api/src/capabilities/entity-resolution/`, and tests.
- Changed: `entity-resolution` (resolver result and hook), `evidence/index.ts`, `capture/index.ts` (exports only). No `app.ts`, `main.ts` or shared-index edit.
