Story: US-0504
Feature: F-05
Implements #67
Depends on: #64, #96, #65
Touches: evidence, packages/db/migrations

# Review queue: low-confidence values wait for a person instead of being written

## Why

US-0504: a value the AI is unsure about must never look like a fact. ADR-0004 says values below the confidence threshold (default 0.75) go to the decision inbox instead of the record. The ledger (#64) stores only values that were accepted; nothing yet decides between "write" and "ask". This change adds that decision and a queue table to hold the unwritten values with their full evidence.

## What changes

- Migration `packages/db/migrations/NNNN_review_items.sql`: table `review_items` (owner: evidence), one row per held value with the same evidence columns as the ledger, forced RLS, ADR-0010 audit trigger, append-only for `mycrm_app`.
- `pgEvidenceStore` gains `recordValue(workspaceId, input, options?)`: confidence at or above the threshold goes to the ledger through `insertValue`; below it goes to `review_items` and nothing is written to the ledger. The default threshold is 0.75.
- `pgEvidenceStore` gains `listReviewItems(workspaceId, { limit, cursor })`: newest first, keyset pages.
- The same migration replaces `evidence_delete_for_record()` (from #96, also replaced by #65) so deleting a record (contact, company, deal, task or note, the tables #96 triggers on) also deletes its held `review_items` rows and their quotes, in the same transaction, audited.
- Depends on #64: the ledger, `insertValue`, the input type and the evidence constraints. Depends on #96: the record-delete trigger function this change extends. Depends on #65: it replaces the same function to delete `person_edits`, so this change is built after it and keeps that delete. All touch the `evidence` capability; this one is built last.

## Out of scope

- The decision inbox page, approve and reject, batch actions and moving an accepted item into the ledger (US-0702 adds `status` and the update grant).
- A per-workspace threshold setting and its UI: ADR-0004 says the threshold is a workspace setting; here the caller may only raise it above the default 0.75. A later settings change stores it.
- Routes, UI, and callers (capture US-0304 and entity resolution call `recordValue` later).

## Impact

- New: `packages/db/migrations/NNNN_review_items.sql`.
- Changed: `apps/api/src/capabilities/evidence/` (store, index exports); no `app.ts`, no shared index edit.
