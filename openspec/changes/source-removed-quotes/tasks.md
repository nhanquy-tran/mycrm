## Database
- [ ] Migration `NNNN_source_removed_quotes.sql`: nullable quotes, `quote_removed_at`, checks, guard triggers, `evidence_remove_quotes`, `decisions_remove_proposal_quotes` (42501 unless the owner bypasses RLS; revoke from public, then grant to `mycrm_app`), replacement `proposals_guard_transition` (full copy of the 0044 version plus the two exceptions; nullability via `alter column ... drop not null` and `add constraint`; `-- owner:` on each function; no new column grant)
- [ ] Isolation-harness fixture rows with a removed quote

## API
- [ ] evidence: `removeQuotesForSources`, export it; `listFieldEvidence` returns a null quote and `quoteRemoved`
- [ ] decisions: `removeProposalQuotes` (scrub, reject pending with `source_removed`), export it; `listProposals` null quote
- [ ] capture: the id query returns each matched item's `id::text` and `source_id`; `QuoteRemovers` type, call it in `purgeMailboxData` and `addExclusion`; wire in `apps/api/src/main.ts`
- [ ] capture/search.ts: export the `ADDRESS` and `DOMAIN` expressions as one shared fragment; mail search and exclusion matching both use it
- [ ] Handle a null quote in every reader: `evidence/routes.ts`, `evidence/store.ts`, `listProposals`, and any AI context builder that reads `quote` or `evidence_quote` (no text shown or sent)

## Tests
- [ ] `apps/api/src/capabilities/evidence/remove-quotes.db.test.ts`, `apps/api/src/capabilities/decisions/remove-quotes.db.test.ts`, `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.test.ts`, `apps/api/src/capabilities/connections/connections.db.test.ts`, `apps/web/src/SourcePopover.test.tsx`, `apps/web/src/InboxPage.test.tsx`

## Web
- [ ] `SourcePopover.tsx` and `InboxPage.tsx` show "Quote removed" for a null quote
