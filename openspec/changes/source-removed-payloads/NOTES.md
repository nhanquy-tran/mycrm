## Docs to update (after merge, by a person or the docs job)
- `docs/product/feature-map.yml`: mark US-0302 done once built.
- `docs/decisions/0004-evidence-ledger.md`: extend the line #287 adds with "Mail text in proposal payloads is removed the same way."

## For the lead
- The issue says quotes on `memory_facts`; the table is `facts` and has no quote column. A fact's quote is `field_values.quote`, which #287 removes, so this change only adds a `sourceRemoved` flag to the facts read.
- The `send-mail` draft (`outbound_mail`) is left to ADR-0012 retention; say so if the owner wants it purged too.
