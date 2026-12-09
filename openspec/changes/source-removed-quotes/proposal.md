Depends on: none
Touches: capture, evidence, decisions, apps/api/src/main.ts, apps/api/src/app.ts, apps/api/src/capabilities/capture/purge.ts, apps/api/src/capabilities/capture/search.ts, apps/api/src/capabilities/capture/exclusion-store.ts, apps/api/src/capabilities/evidence/field-evidence.ts, apps/api/src/capabilities/decisions/proposal-list.ts, apps/api/src/capabilities/evidence/routes.ts, apps/api/src/capabilities/evidence/store.ts, apps/api/src/capabilities/memory/review.ts, apps/api/src/capabilities/memory/facts-read.ts, packages/shared/src/index.ts

# A mailbox purge or sender exclusion deletes the quotes taken from that mail

Story: US-0302
Feature: F-03
Requirement IDs: CAP-70..79

## Why

Owner decision (10 Dec): quotes are deleted, not redacted. Disconnecting and purging a mailbox (CAP-41) or adding a sender or domain exclusion (US-0302) must not leave the quotes taken from that mail in the evidence ledger or the decision inbox. The value stays; only the quote goes. This change removes quotes only: mail text in `memory_facts` and in `proposals.payload` (for example the fact quotes of a pending `memory.facts` proposal) stays until #314 is built, and US-0302 is not done until #314 is merged.

## What changes

- Migration `packages/db/migrations/NNNN_source_removed_quotes.sql` (`NNNN` = next free number on main): `field_values.quote`, `review_items.quote` and `proposals.evidence_quote` become nullable, each with a new `quote_removed_at timestamptz`; a null quote is allowed only with `quote_removed_at` set. No drop, no retype, existing rows untouched.
- Evidence exports `removeQuotesForSources`; decisions exports `removeProposalQuotes`. Both take the caller's client and a list of source keys: for each matched mail item both its `id::text` and its `capture_items.source_id` (`account:messageid`), because pipelines store the latter and the agent surface the former.
- `purgeMailboxData` and `addExclusion` call both removers (injected as `QuoteRemovers`, a required parameter; bound in `main.ts` for the purge and in `app.ts` where the exclusion store is built) in the same transaction as the purge or the exclusion insert. This covers disconnect, reconnect with another account, and a new sender or domain exclusion.
- A pending proposal whose source mail is removed is rejected with reason `source-removed`. The issue text says `source_removed`; the existing check from `0034_proposals.sql` allows only lower-case words joined by hyphens, so the code is `source-removed` and the check is unchanged.
- Every API reader returns a removed quote as null (never text or an empty string); field-evidence reads add `quoteRemoved`, including `/evidence/value` and `/evidence/values`.
- MODIFIED: EVD-02 and DEC-30 (a quote is non-null unless removed).

## Out of scope

- `memory_facts` quotes and mail text in `proposals.payload`: follow-up issue #314 (same owner decision; it reuses this change's functions and matching). #314 is a hard follow-up: US-0302 is not done until it is merged.
- The web display of a removed quote (the proposals parser in `apps/web/src/api.ts` accepting a null quote, the why? popover, the value history panel and the inbox card showing "Quote removed"): issue #323, to ship in the same release.
- Label exclusions (no label is stored on captured mail, so none match).
- Deleting released mail rows on purge; only quotes are in scope.
- A new ADR; the ADR-0004 amendment is stated in `design.md`.
