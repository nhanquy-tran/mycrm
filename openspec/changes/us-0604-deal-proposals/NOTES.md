# Notes

## Docs to update
None.

## Note for the lead
A pending proposal's evidence quote holds at most 200 characters from a released mail. The mailbox purge (US-0304, `capture/purge.ts`) deletes only `held` items, and `deal_threads` rows come from released items, so the cascade from `capture_items` fires only when the workspace is deleted, which removes the proposal too. Nothing is left behind today; if a later change purges released mail, it should also reject or redact pending proposals with that `source_id`.
