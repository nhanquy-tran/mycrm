# Notes

Docs to update: none.

Order: builds after #173 (store), then #175 (facts panel, shares `app.ts` and `memory/index.ts`), then #199 (merge moves facts, also edits `memory/index.ts` and the memory store), then this change. The `memory` spec exists once #173 archives; this delta is ADDED to it.

Follow-up (not in this change): a person's retire is not durable; an AI assert right after a retire creates a new active fact. Open an item so ADR-0004 ("a person's edit wins") also holds for retires.
