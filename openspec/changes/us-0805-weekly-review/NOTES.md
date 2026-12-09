# Notes

## Docs to update

- `docs/platform-notes.md`: add "The `settings` action class has one approval handler, registered by customisation (#186); a new `settings` proposer adds a `payload.kind` case to that dispatch (memory adds `memory.playbook`)."
- `docs/platform-notes.md`: add "A worker job that runs with no tenant lists workspaces through a security-definer function returning ids only (capture: `list_held_workspaces`, memory: `list_review_workspaces`). Such a function works only while its owner bypasses RLS (hosting gate #30)."

## For other changes

- #177 (us-0804-playbook-memory): this change calls the playbook save as stated in its proposal (passed client, caller's transaction, advisory lock taken there, source `person` with the actor, `version_conflict` on a stale version).
- #186 (spec merged in #229): owns `settingsHandler` in `customisation/describe.ts`, registered in `main.ts`. This change builds after it and adds the `memory.playbook` case there.
- #187 (spec PR 243): also adds a case (`custom_field_backfill`) to `settingsHandler`; whichever builds second keeps both cases. Owner: a kind-keyed registry in decisions would remove the cross-capability call (a later change to #169).
- #177: its PUT opens its own transaction; the save function it exports must not, so the approval's transaction holds the lock (MEM-53 rollback case).
