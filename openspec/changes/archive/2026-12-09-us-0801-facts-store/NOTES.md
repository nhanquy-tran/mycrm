# Notes

## Docs to update

- `docs/platform-notes.md`, next to the `evidence_delete_for_record` line: `memory_delete_for_subject` (US-0801) needs an owner that bypasses RLS (`rolsuper` or `rolbypassrls`) and fails closed (42501) otherwise; hosting gate #30 must keep that.
- `docs/product/feature-map.yml`: US-0801 status once built (completion review adds it).

## Summary

- Migration `0031_memory_facts.sql`: `facts` table (checks, partial unique index, forced RLS, column-level update grant, audit trigger) and `memory_delete_for_subject()` triggers on contacts, companies, deals.
- `apps/api/src/capabilities/memory/store.ts`: `assertFact`, `listFactsAsOf`, `memoryTx`, `pgMemoryStore`, `MemoryError` with the codes from the design. Concurrency uses `pg_advisory_xact_lock`; the default `valid_from` is `clock_timestamp()` read after the lock.
- Verified by `facts.db.test.ts` (MEM-01..09, against real Postgres) and the `facts` fixture in `isolation.db.test.ts`.
- Deviation from design: the evidence lookup is a plain `select`, not `for share`, because `mycrm_app` has no UPDATE grant on `field_values` (`for share` would fail with 42501). The `for share` lock on the subject row still keeps the evidence alive, since evidence is only deleted with its record.

## Follow-ups

- Before the first fact writer (#174 or #176) lands: open an issue so the contact merge in `apps/api/src/capabilities/records/entities.ts` moves the dropped contact's facts through a function exported by `memory` (rule 9), with a conflict rule for the one-active-fact index; today the merge delete would delete them.
