# Tasks

## 1. Tests first (titles start with the requirement ID)

- [x] 1.1 `apps/api/src/capabilities/memory/move.db.test.ts` (real Postgres): MEM-60, MEM-62, MEM-63, MEM-64, MEM-67.
- [x] 1.2 `apps/api/src/capabilities/entity-resolution/merge-facts.test.ts` (real Postgres, through the accept route): MEM-61, MEM-65, MEM-66.

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_memory_facts_move.sql` (next free number on main): `grant update (subject_id) on facts to mycrm_app;` with a comment that the grant belongs to `memory`.

## 3. API

- [x] 3.1 `apps/api/src/capabilities/memory/move.ts`: `moveContactFacts` on the in-transaction store; export it from `apps/api/src/capabilities/memory/index.ts`.
- [x] 3.2 `apps/api/src/capabilities/entity-resolution/merge-routes.ts`: in `accept`, call the export after the suggestion is marked accepted and before the records merge.

## 4. Finish

- [x] 4.1 Run `npm run check` and fix all failures.
