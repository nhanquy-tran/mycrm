Depends on: #173, #175, #199
Touches: memory, apps/api/src/app.ts, apps/api/src/capabilities/memory/index.ts, apps/api/src/capabilities/memory/store.ts, apps/api/src/capabilities/memory/corrections.routes.ts

# A person's correction becomes a trusted fact

Story: US-0803
Feature: F-08
Requirement IDs: MEM-30..39

## Why

US-0803: when a member sees a wrong fact they must be able to correct or retire it, and the CRM must keep the correction. #173 already ranks a person fact above an AI fact inside `assertFact`; this item adds the two member actions on a stored fact and proves the ranking end to end. #175 (facts panel) and #199 (merge moves facts) share `app.ts`, `memory/index.ts` and the store, so this builds after both.

## What changes

- `memory` store: `correctFact` (person assert on the fact's own subject and predicate with a new object) and `retireFact` (retire an active fact without a successor).
- API: `POST /facts/:id/correct` (`{ object }`) and `POST /facts/:id/retire` (`factCorrectionRoutes`), member role, actor kind `person`.

## Out of scope

- Panel buttons and forms (web): a later web item uses these routes.
- Confirming an AI fact as correct (correct with the same object is `unchanged`).
- Stopping an AI from re-asserting a fact a person retired.
- Admission policy for person edits (records routes do not call it either).

## Impact

No migration, no dependency, no new ADR (ADR-0004, 0006, 0010 followed). Grants from #173 already allow `retired_at` and `valid_to` updates.
