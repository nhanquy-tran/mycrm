Depends on: #173, #168, #126, #199
Touches: memory, evidence, entity-resolution, capture, apps/api/src/capabilities/memory/index.ts, apps/api/src/capabilities/evidence/store.ts, apps/api/src/capabilities/entity-resolution/captured.ts, apps/api/src/capabilities/capture/reader.ts, apps/worker/src/main.ts

Story: US-0801
Feature: F-08
Requirement IDs: MEM-10..19
Implements #174

# Facts extracted from released mail through the AI router

## Why

US-0801 wants facts about people and deals kept with the time they were true. The store (#173) exists but nothing writes to it. This item makes the capture worker extract facts from each released mail, through the router, after the resolver has found the contact.

## What changes

- Router task `memory.extract` (small tier, non-essential, autonomy `internal_write`, data classes `mail_metadata` and `mail_body`), declared in `memory/tasks.ts` with its egress purpose. Input is subject and snippet only, wrapped as data by the router.
- `extractMailFacts` (exported by `memory`): runs the task, validates and filters the output, writes each fact with `assertFact` (source `ai`), after `admit` for `internal_write`.
- Evidence for a fact is a `field_values` row on the resolved contact with field `fact:<predicate>`; `insertValue` in `evidence` accepts that field form besides `RECORD_FIELDS` (EVD-71 modified).
- `resolveReleasedItem` calls `extractMailFacts` after `resolveParticipant` for the same item and passes the item's `received_at` as `valid_from`; the capture reader returns that time. The worker passes the router.
- `ExtractionUnavailableError` (new, exported by `memory`) for transient failures, so the capture store's existing retry applies.
- Tests use the recorded fake provider; no network.

## Out of scope

- Facts about companies or deals (subject is the resolved sender contact only); calendar events and transcripts.
- A review queue for low-confidence facts (they are dropped); a facts panel (US-0802); corrections as facts (US-0803).
- Backfilling facts for already resolved items; re-extracting when a prompt changes.
- Editing `docs/` (see `NOTES.md`).

## Impact

- New: `memory/tasks.ts`, `memory/extract.ts` and tests, recorded fixtures for the fake provider.
- Edited: the files named in `Touches`. No migration, no new dependency, no new ADR.
