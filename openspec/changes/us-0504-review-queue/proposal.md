Story: US-0504
Feature: F-05
Implements #67
Depends on: #64
Touches: evidence, packages/db/migrations

# Review queue: low-confidence values wait for a person instead of being written

## Why

US-0504: a value the AI is unsure about must never look like a fact. ADR-0004 says values below the confidence threshold (default 0.75) go to the decision inbox instead of the record. The ledger (#64) stores only values that were accepted; nothing yet decides between "write" and "ask". This change adds that decision and a queue table to hold the unwritten values with their full evidence.

## What changes

- Migration `packages/db/migrations/NNNN_review_items.sql`: table `review_items` (owner: evidence), one row per held value with the same evidence columns as the ledger, forced RLS, ADR-0010 audit trigger, append-only for `mycrm_app`.
- `pgEvidenceStore` gains `recordValue(workspaceId, input, options?)`: confidence at or above the threshold goes to the ledger through `insertValue`; below it goes to `review_items` and nothing is written to the ledger. The default threshold is 0.75.
- `pgEvidenceStore` gains `listReviewItems(workspaceId, { limit, cursor })`: newest first, keyset pages.
- Depends on #64: the ledger, `insertValue`, the input type and the evidence constraints. Both changes touch the `evidence` capability; this one is built after #64.

## Out of scope

- The decision inbox page, approve and reject, batch actions and moving an accepted item into the ledger (US-0702 adds `status` and the update grant).
- A per-workspace threshold setting and its UI: ADR-0004 says the threshold is a workspace setting; here the caller passes it and the default is 0.75. A later settings change stores it.
- Routes, UI, and callers (capture US-0304 and entity resolution call `recordValue` later).
- Deleting held items when a record is deleted (same deferred GDPR path as the ledger).

## Impact

- New: `packages/db/migrations/NNNN_review_items.sql`.
- Changed: `apps/api/src/capabilities/evidence/` (store, index exports); no `app.ts`, no shared index edit.
