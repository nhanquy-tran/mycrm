# Notes

Docs to update: none.

#298 (connection PUT) and #299 (sync state, `owner_missing`) are open changes, not yet in `openspec/specs/`, so this change ADDS requirements instead of MODIFYING theirs. It must be built after both.

IMP-65's wording changes here (MODIFIED): the app role cannot update `workspace_id`; `connected_by` and `connected_at` become updatable through the connect PUT. #298 is not built yet, so its IMP-65 test is written to the new wording when this change is built, or updated by this change's builder if #298 landed first.
