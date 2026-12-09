# Notes

## Summary

- `applyAiValue` drops `admitted` and calls `admit` (`internal_write`, system) on its transaction before any write; `NotAdmittedError` is thrown unless the decision is `run`.
- The resolver admits `record_create` before creating a company or contact and `internal_write` before a hookless fill. `resolveReleasedItem` no longer passes the marker.
- `pgCaptureStore` honours `isHeld`: one attempt, item stays `pending` with `resolve_error` `NotAdmittedError`, claim kept. The worker passes `isHeld`; `NotAdmittedError` is re-exported from `entity-resolution` because the worker imports only that capability path.
- Verified by `npm run check` (586 tests pass) and `npm run build`. The DEC-20 to DEC-26 and CAP-52 tests cover each scenario. `module-check.mjs` was blocked by the sandbox and not run.

## Docs to update

- `docs/decisions/0005-autonomy-levels.md`, at the end: "The temporary `admitted: true` marker on `applyAiValue` is gone; `applyAiValue` and the entity resolver call `admit`."
