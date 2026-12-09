# Tasks

## 1. Tests first
- [ ] 1.1 `apps/api/src/capabilities/memory/retire-durable.db.test.ts` (real Postgres): MEM-01, MEM-70 to MEM-74, MEM-76, MEM-77.
- [ ] 1.2 `apps/api/src/capabilities/memory/extract-retired.test.ts` (fake provider): MEM-75.

## 2. Database
- [ ] 2.1 New migration (next free number): `facts.retired_by`, check, `grant update (retired_by)`.

## 3. API
- [ ] 3.1 `apps/api/src/capabilities/memory/store.ts`: set `retired_by` on every retire, `personRetiredSince`, `skipped_retired` in `assertInTx`, advisory lock in `retireFact`.
- [ ] 3.2 `apps/api/src/capabilities/memory/extract.ts`: pre-check before evidence, `skippedRetired` count.

## 4. Finish
- [ ] 4.1 Run `npm run check` and fix all failures.
