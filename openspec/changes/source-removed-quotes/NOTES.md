## Docs to update (after merge, by a person or the docs job)
- `docs/decisions/0004-evidence-ledger.md`, add under Decision: "The quote span is deleted, not redacted, when its source mail is purged (mailbox disconnect) or excluded (sender, domain). The value and the rest of the evidence stay, and the ledger shows 'source removed'. The database accepts a null quote only together with `quote_removed_at`."
- `docs/product/feature-map.yml`: US-0302 row once built (not edited in the spec PR).

## Open points for the owner
- `memory_facts` and `proposals.payload` can also hold mail text; not covered here.
