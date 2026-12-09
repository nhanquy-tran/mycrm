# Notes

## Summary
Router: tasks with `untrusted` get a per-call random delimiter (`router/delimit.ts`: `wrapData`, `dataRule`), the data-only rule appended to the system prompt, and an output guard (schema → actions → cited ids; any failure or a throwing guard gives `refused_injection`). Delimiter exhaustion (3 draws) refuses before any egress row. `defineTask` enforces the declarations. The fake provider key replaces the delimiter with `DELIM`. Egress: recorder maps the refusal to outcome `invalid_output` + error code + `refusal_reason`; `listEgress` and the shared row type expose it. Migration `0037_ai_egress_refusal_reason.sql` is add-only. Verified by `injection.test.ts` (SAF-01..03, 05..09) and `injection.db.test.ts` (SAF-04, real Postgres); `npm run check` and `npm run build` pass (798 tests). `pack-gates.sh` was not run (the shell denied it).

Docs to update after merge:
- `docs/platform-notes.md`: "Untrusted text goes in a task's `untrusted` field; the router wraps it in per-call random delimiters. Never put mail text in `render` or `system` for a new task."
- `docs/product/feature-map.yml`: US-1401 `planned` → `built` (not edited in the spec PR).

Follow-up items for the build plan (each moves one task onto `untrusted`; until then that task keeps the fixed `<data>` wrapper):
- capture, onboarding, explain (US-0903) and extract facts (US-0801, #174).
