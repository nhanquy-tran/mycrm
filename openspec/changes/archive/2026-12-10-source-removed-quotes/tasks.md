## Database
- [x] Migration `0046_source_removed_quotes.sql`: nullable quotes, `quote_removed_at`, checks, guard triggers, `evidence_remove_quotes`, `decisions_remove_proposal_quotes` (42501 unless the owner bypasses RLS; revoke from public, then grant to `mycrm_app`), replacement `proposals_guard_transition` (full copy of 0044 plus the exceptions; nullability via `alter column ... drop not null` and `add constraint`; `-- owner:` on each function; no new column grant)
- [ ] Isolation-harness fixture rows with a removed quote (test file `packages/db/src/isolation.db.test.ts`; I cannot edit tests, see NOTES.md)

## API
- [x] evidence: `removeQuotesForSources`, export it; `listFieldEvidence` returns a null quote and `quoteRemoved`
- [x] decisions: `removeProposalQuotes` (scrub, reject pending with `source-removed`, hyphen as the 0034 check requires), export it; `listProposals` null quote
- [x] capture: the id query returns each matched item's `id::text` and `source_id`; `QuoteRemovers` type, a required parameter of `purgeMailboxData`, `pgExclusionStore` and `addExclusion` (no optional form); bind it in `apps/api/src/main.ts` (the purge passed to connections) and in `apps/api/src/app.ts` (where `pgExclusionStore` is built), adding lines only
- [x] capture/search.ts: export the `ADDRESS` and `DOMAIN` expressions as one shared fragment; mail search and exclusion matching both use it
- [x] Null quote in every reader listed in design.md Reads: `evidence/field-evidence.ts`, `evidence/routes.ts` (history without `?? ""`, and the view mapper for `/evidence/value` with `quoteRemoved`), `evidence/store.ts` (evidence-view and row types `quote: string | null`, columns and view mapper, review items), `memory/facts-read.ts` (already nullable), `memory/review.ts` (skip a change whose evidence quote is null), `decisions/proposal-list.ts`; shared types in `packages/shared/src/index.ts`

## Tests
- [x] Tests were written by the test writer: `apps/api/src/capabilities/evidence/remove-quotes.db.test.ts`, `apps/api/src/capabilities/decisions/remove-quotes.db.test.ts`, `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.test.ts`, `apps/api/src/capabilities/connections/connections.db.test.ts`, `apps/api/src/capabilities/evidence/routes.db.test.ts`, `apps/api/src/capabilities/memory/review.db.test.ts`
