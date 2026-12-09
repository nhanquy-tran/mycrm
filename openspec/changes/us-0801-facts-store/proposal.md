Depends on: #64, #58
Touches: memory, packages/db/migrations

# Bi-temporal facts store: assert, retire on contradiction, query as of a date

Story: US-0801
Feature: F-08
Requirement IDs: MEM-01..09

## Why

US-0801: members need facts about people, companies and deals kept with the time they were true, so "what was true last month" has an answer. ADR-0006 makes memory bi-temporal and append-only: a contradicting fact retires the old one and nothing is deleted. This item is the storage and query layer only; later items (corrections, playbook, weekly review) build on it.

## What changes

- New capability `apps/api/src/capabilities/memory` with a store (`pgMemoryStore`, and `memoryTx` for use inside a caller's transaction) offering `assertFact` and `listFactsAsOf`.
- One migration `packages/db/migrations/NNNN_memory_facts.sql` (`NNNN` = next free number on main) creates `facts` (owner: memory) with forced RLS, the audit trigger, and a `security definer` trigger function `memory_delete_for_subject()` on `contacts`, `companies` and `deals` (the #96 pattern): deleting a record deletes its facts in the same transaction. This is the only delete path.
- `assertFact` retires the active fact for the same subject and predicate when the object differs (sets `valid_to` and `retired_at`), then inserts the new one. A fact from a person is never retired by an AI fact.
- `listFactsAsOf` returns the facts of a subject that were true at a given date.

## Out of scope

- HTTP routes, UI, admission wiring (ADR-0005): the first caller adds them; the store is called only from server code that has already been admitted.
- Extracting facts with AI, person corrections as a flow (US-0803), playbook memory (US-0804), weekly review (US-0805).
- The knowledge-time axis in queries ("what did we believe on date X"): `recorded_at` and `retired_at` are stored, only valid time is queryable here.
- Facts about tasks and notes; multi-valued predicates (one active object per subject and predicate here).
- Moving facts when duplicate contacts merge (same note as the #96 evidence cascade: a merge must move them before deleting the loser).

## Impact

- New: `packages/db/migrations/NNNN_memory_facts.sql`, `apps/api/src/capabilities/memory/` (store, index, tests), one isolation-harness fixture for `facts` in `packages/db/src/isolation.db.test.ts`.
- No new dependency, no shared index edit, no new ADR (ADR-0004, 0006, 0010 followed).
