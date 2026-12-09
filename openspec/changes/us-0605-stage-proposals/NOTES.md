# Notes

## Docs to update
None.

## Note for the lead
- A pending proposal's evidence quote holds at most 200 characters from a released mail. As in #179's notes, if a later change purges released mail, it should also reject or redact pending proposals with that `source_id`.
- A failed or crashed check is never retried (lead decision: a once-only claim). If missed suggestions matter later, add a lease and attempts as #179's `deal_threads` does.
