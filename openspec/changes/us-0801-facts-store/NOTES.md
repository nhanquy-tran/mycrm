# Notes

## Docs to update

- `docs/platform-notes.md`, next to the `evidence_delete_for_record` line: `memory_delete_for_subject` (US-0801) needs an owner that bypasses RLS (`rolsuper` or `rolbypassrls`) and fails closed (42501) otherwise; hosting gate #30 must keep that.
- `docs/product/feature-map.yml`: US-0801 status once built (completion review adds it).
