Depends on: #287
Touches: decisions, memory, apps/api/src/capabilities/decisions/index.ts, apps/api/src/capabilities/memory/facts-read.ts, apps/api/src/main.ts, apps/api/src/app.ts, packages/shared/src/index.ts

# A purge or exclusion also removes mail text from memory facts and proposal payloads

Story: US-0302
Feature: F-03
Requirement IDs: CAP-80..89

## Why

Owner decision (10 Dec): text taken from purged or excluded mail is deleted, not redacted. #287 removes the quotes in `field_values`, `review_items` and `proposals.evidence_quote`. Mail text still sits in `proposals.payload` (the `facts` of a `memory.facts` proposal, the `items` of a `custom_field_backfill` proposal, whatever an agent put in `propose_change`), in any status: pending, approved whose handler has not run, and done or rejected. US-0302 is done when this merges.

## What changes

- Memory facts: the `facts` table has no quote column. An AI fact shows its quote by joining `field_values` through `evidence_id`, which #287 already nulls. The fact keeps its value; this change only adds `sourceRemoved` to the fact entry so a reader can say "source removed" (web display is a separate issue). No write to `facts`.
- Migration `packages/db/migrations/NNNN_source_removed_payloads.sql` (next free number on main): a `security definer` function `decisions_remove_proposal_payloads(keys text[])` and a `proposals_guard_transition` replacement that lets a non-app role change `payload` only to the tombstone. No new column, no new grant.
- `removeProposalPayloads` (decisions) calls it. `removeProposalSourceText` in `decisions/index.ts` runs #287's `removeProposalQuotes` and then `removeProposalPayloads` with the same keys; `main.ts` and `app.ts` bind it where #287 binds `removeProposalQuotes`. The capture code and `QuoteRemovers` are unchanged, so purge and exclusion get the removal inside their existing transaction.
- A proposal matches when `source_type = 'message'` and `source_id` is a key, or a `payload.items[*].sourceId` is a key (a backfill proposal carries one source per item). The payload becomes `{"kind": <kind>, "sourceRemoved": true}`. A pending match is rejected with `source-removed`; any other status keeps its status and decision.

## Out of scope

- Web display of "source removed" on facts and proposals (issue #323).
- `outbound_mail` subject and body and the `send-mail` summary: text the member or the draft task wrote, not mail text; they keep their own 30-day redaction (ADR-0012).
- `memory.playbook` payloads (derived from facts, not keyed to one mail), the audit log (ids only) and `capture_items` themselves.
- A new ADR; the ADR-0004 amendment from #287 covers it.
