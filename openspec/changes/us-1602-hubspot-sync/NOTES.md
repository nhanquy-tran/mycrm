## Docs to update (after merge; builds cannot edit `docs/`)

- `docs/decisions/0005-autonomy-levels.md`: note that HubSpot sync holds a page silently at `suggest` (no inbox proposal).
- `docs/platform-notes.md`: add "`list_hubspot_sync_workspaces()` works only while its owner bypasses RLS, like `list_held_workspaces()` (hosting gate #30)."
- `docs/platform-notes.md`: add "HubSpot search returns at most 10,000 results per query and 100 per page; the sync pages by a `(modified date, hs_object_id)` cursor, never by offset."
