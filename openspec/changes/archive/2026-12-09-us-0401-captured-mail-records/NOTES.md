# Notes

## Summary

- `resolveParticipant` returns `written` (each entry also carries `confidence`) and accepts `onWritten(client, written)` and an optional raw `sender` string (used as the quote for sender-derived values). With a hook, fills of null columns on reused contacts and companies are listed, not written; without one, behaviour is as in #73.
- `captureReader(client).getItem(id)` in `capture/reader.ts`, exported from `capture/index.ts`; it returns null for a missing or other-workspace id and `resolveReleasedItem` turns that into `ItemNotFoundError`.
- `resolveReleasedItem` (`entity-resolution/captured.ts`) reads the item, throws `ItemNotReleasedError` for a held one, resolves the sender in one transaction and sends each entry through `applyAiValue(..., { client, admitted: true })`, skipping fields whose winner is a person edit.
- Verified by `captured.test.ts` (ENT-40, 41, 44-48), `captured-atomic.test.ts` (ENT-42) and `captured-isolation.test.ts` (ENT-43), all run against the real database. `npm run check` and `npm run build` pass.
- Task 4.3 stays open: it is tracked in US-0701.
- Not run: `module-check.mjs` and `pack-gates.sh` were refused in this environment.

## Docs to update

- `openspec/specs/entity-resolution/spec.md` is updated on archive. No other docs.
