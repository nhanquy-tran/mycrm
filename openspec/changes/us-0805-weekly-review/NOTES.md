# Notes

## Docs to update

- `docs/platform-notes.md`: add "The `settings` action class has one approval handler, registered by memory; a new `settings` proposer adds a `payload.kind` to its dispatch."
- `docs/platform-notes.md`: add "A worker job that runs with no tenant lists workspaces through a security-definer function returning ids only (capture: `list_held_workspaces`, memory: `list_review_workspaces`)."

## For other changes

- #177 (us-0804-playbook-memory): this change calls the playbook save as stated in its proposal (passed client, caller's transaction, advisory lock taken there, source `person` with the actor, `version_conflict` on a stale version).
- #186 (`settings` proposals): adds its `payload.kind` to the `settings` dispatch registered here instead of registering a second handler.
