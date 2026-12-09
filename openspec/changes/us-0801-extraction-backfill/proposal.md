Depends on: #313
Touches: memory, capture, apps/api/src/capabilities/capture/store.ts, apps/api/src/capabilities/capture/index.ts, apps/api/src/capabilities/capture/search.ts, apps/api/src/capabilities/capture/purge.ts, apps/api/src/capabilities/entity-resolution/captured.ts, apps/api/src/capabilities/entity-resolution/index.ts, apps/worker/src/main.ts

# Extraction backfills mail it skipped while the AI budget was closed

Story: US-0801
Feature: F-08
Requirement IDs: MEM-78..87

## Why

Owner decision 10 Dec supersedes the no-backfill part of lead decision 28. Today a released mail whose extraction is refused by the budget (`cap_reached`, `budget_unavailable`) is marked `resolved` and its facts are lost. It is now marked `extraction_skipped`, and a worker tick re-runs extraction when the budget reopens.

## What changes

- A live resolve whose extraction is skipped for a budget code sets `resolve_state = 'extraction_skipped'` and `resolve_error` to the code (MEM-78, CAP-50).
- New worker job `extract-backfill`: per workspace, expires items older than 30 days, then re-runs extraction on at most 20 skipped items, oldest first, and stops at the first budget refusal (MEM-79, MEM-80).
- Excluded or purged mail is never backfilled (MEM-81). Admission and the injection guard are the live path's, unchanged (MEM-82).
- Leased, guarded claims keep concurrent ticks from extracting twice (MEM-83); failures leave items skipped (MEM-84); workspaces stay isolated (MEM-85); the migration adds the states (MEM-86); the job is registered in the worker (MEM-87).

## Order

Open spec PR #313 (US-0302) also changes mailbox purge and exclusion matching and exports the shared sender-matching SQL fragment from `search.ts`. This change builds after it and reuses that fragment; it only adds one statement to the purge.

## Out of scope

- No new route, page or setting; no change to the cost gate or router.
- No backfill of items skipped for other reasons (`input_invalid`, `invalid_output`, `empty`, `not_admitted`): those still resolve as today.
- Items already `resolved` before this ships are not revisited.
- No batch (async) provider mode.
