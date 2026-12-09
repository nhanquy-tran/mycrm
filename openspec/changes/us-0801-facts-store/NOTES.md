# Notes

## Docs to update

- `docs/platform-notes.md`, next to the `evidence_delete_for_record` line: `memory_delete_for_subject` (US-0801) needs an owner that bypasses RLS (`rolsuper` or `rolbypassrls`) and fails closed (42501) otherwise; hosting gate #30 must keep that.
- `docs/product/feature-map.yml`: US-0801 status once built (completion review adds it).

## Follow-ups

- Before the first fact writer (#174 or #176) lands: open an issue so the contact merge in `apps/api/src/capabilities/records/entities.ts` moves the dropped contact's facts through a function exported by `memory` (rule 9), with a conflict rule for the one-active-fact index; today the merge delete would delete them.
