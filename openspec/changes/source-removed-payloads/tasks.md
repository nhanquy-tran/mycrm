## Database
- [ ] Migration `NNNN_source_removed_payloads.sql`: `decisions_remove_proposal_payloads` (42501 unless owner bypasses RLS; revoke from public, grant to `mycrm_app`; `-- owner: decisions`), replacement `proposals_guard_transition` (copy of the highest-numbered version plus the payload tombstone exception)
- [ ] Isolation-harness fixture: a proposal with a tombstoned payload

## API
- [ ] decisions: `removeProposalPayloads` in a new file; `removeProposalSourceText` and its export in `index.ts`
- [ ] `apps/api/src/main.ts`, `apps/api/src/app.ts`: bind `removeProposalSourceText` where `removeProposalQuotes` is bound
- [ ] memory: `listFactsPage` returns `sourceRemoved`; `FactEntry` in `packages/shared/src/index.ts`

## Tests
- [ ] `apps/api/src/capabilities/decisions/remove-payloads.db.test.ts`, `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.db.test.ts`, `apps/api/src/capabilities/memory/facts-read.db.test.ts`
