# Notes

Docs to update: none.

Order: builds after #173 (store), then #175 (facts panel, shares `app.ts` and `memory/index.ts`), then #199 (merge moves facts, also edits `memory/index.ts` and the memory store), then this change. The `memory` spec exists once #173 archives; this delta is ADDED to it.

## Summary

- `memory/store.ts`: `correctFact` and `retireFact` on `MemoryStore`, `pgMemoryStore` and `memoryTx`. Both read the fact by id, take the (workspace, subject, predicate) advisory lock, re-read the same id and refuse with `fact_not_active` if it was retired meanwhile (MEM-32). Correction retires with `greatest(clock_timestamp(), valid_from)` and inserts the `person` fact at that instant; the same object is `unchanged`.
- `memory/corrections.routes.ts`: `POST /facts/:id/correct` and `/retire`, member role, mounted in `app.ts`. Status mapping: 400 `invalid_fact`, 404 `fact_not_found`, 409 `fact_not_active` / `conflict`, 503 `unavailable` (MEM-33, MEM-34).
- Verified by `corrections.routes.test.ts` and `corrections.db.test.ts`; `npm run check` and `npm run build` pass.

Follow-up (not in this change): a person's retire is not durable; an AI assert right after a retire creates a new active fact. Open an item so ADR-0004 ("a person's edit wins") also holds for retires.
