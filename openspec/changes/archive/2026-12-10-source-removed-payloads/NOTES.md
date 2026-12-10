## Docs to update (after merge, by a person or the docs job)
- `docs/product/feature-map.yml`: mark US-0302 done once built.
- `docs/decisions/0004-evidence-ledger.md`: extend the line #287 adds with "Mail text in proposal payloads is removed the same way."

## Summary
- Migration `0048_source_removed_payloads.sql`: `decisions_remove_proposal_payloads` (one set-based update: tombstone payload, reject pending rows with `source-removed`, idempotent) and a `proposals_guard_transition` copy of 0047 that lets a non-app role write only `{"kind": <old kind>, "sourceRemoved": true}`.
- `removeProposalPayloads` and `removeProposalSourceText` (quotes, then payloads) in `decisions/remove-payloads.ts`; bound in `main.ts` and `app.ts`.
- `listFactsPage` returns `sourceRemoved` for AI facts (`field_values.quote_removed_at`).
- Verified: CAP-80..85 by the db tests listed in tasks.md; `npm run check` (1027 tests, with Postgres) and `npm run build` pass.

## Test concerns
- None with the tests. Not done: the isolation-harness fixture for a tombstoned proposal payload (`packages/db/src/isolation.db.test.ts`, `proposals` fixture) is a protected test file; the harness passes without it. Suggested change: use `'{"kind": "memory.facts", "sourceRemoved": true}'` instead of `'{}'` as the payload.

## For the lead
- The issue says quotes on `memory_facts`; the table is `facts` and has no quote column. A fact's quote is `field_values.quote`, which #287 removes, so this change only adds a `sourceRemoved` flag to the facts read.
- The `send-mail` draft (`outbound_mail`) is left to ADR-0012 retention; say so if the owner wants it purged too.
