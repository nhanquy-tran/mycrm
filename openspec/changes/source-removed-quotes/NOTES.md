## Docs to update (after merge, by a person or the docs job)
- `docs/decisions/0004-evidence-ledger.md`, add under Decision: "The quote span is deleted, not redacted, when its source mail is purged (mailbox disconnect) or excluded (sender, domain). Only the quote is deleted; the value and the rest of the evidence stay, and the ledger shows the quote as removed. Mail text in memory facts and proposal payloads is handled by #314. The database accepts a null quote only together with `quote_removed_at`."
- `docs/product/feature-map.yml`: US-0302 row once built (not edited in the spec PR).

## Open points for the owner
- `memory_facts` quotes and mail text in `proposals.payload` are covered by follow-up issue #314 (named in proposal.md Out of scope); #314 blocks calling US-0302 done.
- Web display of removed quotes is issue #323 (split from this change); release it together with this change.
