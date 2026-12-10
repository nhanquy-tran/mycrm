# Notes

Docs to update: none.

#298 (connection PUT) and #299 (sync state, `owner_missing`) are open changes, not yet in `openspec/specs/`. Safe order: build and archive #298 and #299 first; this change's builder then rewrites that one IMP-65 assertion (the MODIFIED requirement here) so no merged test is contradicted.

IMP-65's wording changes here (MODIFIED): the app role cannot update `workspace_id`; `connected_by` and `connected_at` become updatable through the connect PUT. #298 is not built yet, so its IMP-65 test is written to the new wording when this change is built, or updated by this change's builder if #298 landed first.

For #300's builder: a tick that read the old `connected_by` can write `owner_missing` just after a reconnect, so the page may show paused until the next good tick.
