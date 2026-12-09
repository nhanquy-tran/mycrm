# Tasks

## 1. Tests first
- [x] 1.1 `apps/api/src/capabilities/memory/corrections.db.test.ts` (real Postgres): MEM-30, MEM-31, MEM-32 (both orders, forcing the lock order), MEM-34 (isolation).
- [x] 1.2 `apps/api/src/capabilities/memory/corrections.routes.test.ts` (fake store): MEM-33 status mapping including 409 `conflict`, MEM-34 503.

## 2. API
- [x] 2.1 `apps/api/src/capabilities/memory/store.ts`: `correctFact`, `retireFact` on `MemoryStore`, `pgMemoryStore` and `memoryTx`; refactor the in-transaction assert so a correction re-reads the fact by id after the advisory lock.
- [x] 2.2 `apps/api/src/capabilities/memory/corrections.routes.ts`: `factCorrectionRoutes` with the member role declared on both routes; export from `index.ts`; mount in `apps/api/src/app.ts` next to the evidence routes.

## 3. Finish
- [x] 3.1 Run `npm run check` and fix all failures.
