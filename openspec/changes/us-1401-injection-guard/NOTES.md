# Notes

Docs to update after merge:
- `docs/platform-notes.md`: "Untrusted text goes in a task's `untrusted` field; the router wraps it in per-call random delimiters. Never put mail text in `render` or `system` for a new task."
- `docs/product/feature-map.yml`: US-1401 `planned` → `built` (not edited in the spec PR).

Follow-up items for the build plan (each moves one task onto `untrusted`; until then that task keeps the fixed `<data>` wrapper):
- capture, onboarding, explain (US-0903) and extract facts (US-0801, #174).
