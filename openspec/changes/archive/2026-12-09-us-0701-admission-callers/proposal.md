Depends on: #166, #118, #126, #132
Touches: records, entity-resolution, capture, apps/api/src/capabilities/capture/store.ts, apps/worker/src/main.ts, apps/api/src/capabilities/records/ai-value.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/capabilities/entity-resolution/index.ts, apps/api/src/capabilities/entity-resolution/captured.ts

Story: US-0701
Feature: F-07
Implements #168

# Replace the `admitted: true` marker with the admission call

## Why

ADR-0005: nothing bypasses admission. Today `applyAiValue` (#118) trusts a caller-set `admitted: true`, and the captured-mail resolver (#76, run by the capture release worker, #132) sets it without asking. #166 adds `admit`; this item makes the callers use it.

## What changes

- `applyAiValue` drops `options.admitted` and calls `admit` (class `internal_write`, actor `system`) on its transaction before any write. Only `run` writes.
- The resolver (`pgEntityResolver`) admits `record_create` before it creates a contact or company, and `internal_write` before it fills a field of an existing contact without the hook.
- `NotAdmittedError` (new, exported by `records`, reused by the resolver) is thrown on `propose` or `refuse`; the transaction rolls back and nothing is written.
- `resolveReleasedItem` stops passing the marker.
- The capture store gets an `isHeld` option: a held error ends the attempt loop at once, leaves the item `pending` with `resolve_error` `NotAdmittedError`, and the sweep tries it again only after its 5-minute lease. The worker passes `isHeld` for `NotAdmittedError`; transient errors keep the backoff path.

## Out of scope

- The decision inbox and the "told" notice for `do_and_tell` and `suggest` (US-0702): a `propose` is held, not queued.
- Undo, token scopes (#191), settings UI.
- Admission for merges, stage moves, sends and deletes: each later item calls `admit` for its own class.
- Editing `docs/` (see `NOTES.md`).
