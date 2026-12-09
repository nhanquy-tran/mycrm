Story: US-0401
Feature: F-04
Implements #76
Depends on: #69, #73, #64, #65, #96, #118
Touches: entity-resolution, capture

# Released mail becomes contacts and companies, each value with evidence

## Why

US-0401: captured mail must turn into people and companies without a member cleaning up, and ADR-0004 says no value is written without evidence. The resolver (#73) creates the records but writes no evidence, and nothing yet connects a released capture item (#69) to it. This change joins them: one call takes a released item, resolves the sender and writes the records and their evidence in one transaction.

## What changes

- `resolveParticipant` (#73) also returns `written`: one entry per value it newly wrote (record table, record id, `field`, `value`, `quote`, `kind`), where `quote` is the exact sender string or signature line the value came from, `field` is the view property name from #118's allow-list (`title`, not a column name), and `kind` is `created` (a value on a record this resolve inserted) or `fill` (a value for a null column of a record it reused). It also accepts an optional `onWritten(client, written)` hook, called once inside its transaction.
- When the hook is given, the resolver does not fill reused records itself: it lists the fill, and the hook sends every entry (fills and values on records just inserted) through #118's `applyAiValue` with `options.client` set to the resolver's client, so each value and its evidence take #118's one AI write path. An entry whose field already has a person edit (including a cleared field) is skipped, so it gets no ledger row and a repeat adds none. Without the hook, #73's behaviour is unchanged.
- `captureReader(client)` exported from `apps/api/src/capabilities/capture/index.ts`: reads one item by id on a caller's client.
- `resolveReleasedItem(pool, { workspaceId, itemId })` in entity-resolution: reads a `released` item, resolves its sender (signature text = snippet), and in the same transaction stores one evidence entry per written value (`source_type` `message`, `source_id` the item's provider message id, `model` `rules`, `task` `resolve-participant`, confidence 1 for the sender address, 0.8 for a signature line).
- No migration and no new table.

## Out of scope

- Calling `resolveReleasedItem` when an item is released, and retrying it: no open change owns this yet (US-0304's sync worker lists records out of scope). It needs a follow-up issue that depends on this one; this change defines which errors are permanent and which may be retried (design, Failure modes). No route and no UI.
- The review queue for low-confidence values (#67): every value written here is at or above 0.75.
- Backfill: contacts and companies the resolver created before this change (through #73's callers) get no evidence, and records it reuses get none either; only values written from now on have evidence.
- Merge suggestions (US-0402), person-edit history (US-0502), display names and full signatures (the queue stores only sender, subject and snippet).

## Impact

- New: the file captured.ts in `apps/api/src/capabilities/entity-resolution/`, and tests.
- Changed: `entity-resolution` (resolver result and hook), `capture/index.ts` (one export). Evidence and records are used through #118's exports only.
- Order: #69 is merged. Build #73 first, then #65, #96 and #118, then this change. #74 (colleague guard) also builds on `resolveParticipant` but changes no signature; the additions here are optional and additive, so it is unaffected. No `app.ts`, `main.ts` or shared-index edit.
