# Notes

## Docs to update
None.

## Open point for the lead
A pending proposal's summary holds a quote of at most 200 characters from a released mail. The mailbox purge (US-0304) removes `deal_threads` by cascade but does not know about proposals. A follow-up should reject or redact pending proposals whose `source_id` was purged.
