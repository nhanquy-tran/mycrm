# Tasks

## 1. Tests first
- [ ] 1.1 `apps/api/src/capabilities/memory/corrections.db.test.ts` (real Postgres): MEM-30, MEM-31, MEM-32, MEM-34 (isolation).
- [ ] 1.2 `apps/api/src/capabilities/memory/corrections.routes.test.ts` (fake store): MEM-33 status mapping, MEM-34 503.

## 2. API
- [ ] 2.1 `apps/api/src/capabilities/memory/store.ts`: `correctFact`, `retireFact` on `MemoryStore`, `pgMemoryStore` and `memoryTx`.
- [ ] 2.2 `apps/api/src/capabilities/memory/corrections.routes.ts`: `factCorrectionRoutes`; export from `index.ts`; mount in `apps/api/src/app.ts`.

## 3. Finish
- [ ] 3.1 Run `npm run check` and fix all failures.
