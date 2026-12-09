# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/memory/facts.db.test.ts` (real Postgres): MEM-01 to MEM-09.
- [ ] 1.2 `packages/db/src/isolation.db.test.ts`: add the `facts` fixture (MEM-08).

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_memory_facts.sql` (next free number on main): `-- owner: memory` on `facts`, checks, partial unique index, forced RLS, grants, audit trigger; `memory_delete_for_subject()` with the RLS-bypass owner check and `after delete` triggers on `contacts`, `companies`, `deals`.

## 3. API

- [ ] 3.1 `apps/api/src/capabilities/memory/`: store (`assertFact`, `listFactsAsOf`, `memoryTx`, `pgMemoryStore`), types, `index.ts`.

## 4. Finish

- [ ] 4.1 Run `npm run check` and fix all failures.
