# Design: person correction

## Decisions a builder could get wrong

- **Correct = the assert path with source `person`, by fact id.** `correctFact` runs inside the same transaction and advisory lock (workspace, subject, predicate) as the existing in-transaction assert of #173. Refactor that in-transaction part so it can take the fact id: read the row by id, take the lock on its subject and predicate, re-read the row by id after the lock, then retire it and insert the `person` fact with the new trimmed object and the session user as actor. Do not call the public `assertFact` after a separate read. It adds no second write path; MEM-03 and MEM-05 do the retiring and ranking. Expose `correctFact` and `retireFact` on `MemoryStore`, `pgMemoryStore` and `memoryTx`. Outcome `created` or `retired_previous` answers 200 with the new fact; `unchanged` (same object) answers 200 with the existing fact and writes nothing.
- **Only an active fact can be corrected or retired.** Read the row by id under RLS; missing or another workspace's: 404 `fact_not_found`; `retired_at` set: 409 `fact_not_active`. After taking the advisory lock, re-check the same row by id is still active. The correction never re-targets another active fact: if a concurrent correction, retire or AI assert retired the row first, it answers 409 `fact_not_active` and writes nothing (MEM-32, MEM-33).
- **Valid-from of a correction** is `greatest(clock_timestamp(), active.valid_from)`, as the retire does, so a fact whose `valid_from` is up to 60 s in the future (allowed by #173) is still corrected and never throws `valid_from_before_current`.
- **Store refusals map to 409.** If the store still throws `valid_from_before_current` or `conflict` (Postgres 23505 on the one-active-fact index), the route answers 409 `conflict` and writes nothing; it never answers 500 or 503 for them.
- **Retire** sets `valid_to = greatest(clock_timestamp(), valid_from)` and `retired_at = now()` `where id = $1 and retired_at is null`; zero rows means 409. No new row; nothing is deleted (ADR-0006).
- **AI cannot undo a person.** Already true in `assertFact` (MEM-05: `kept_person`); a retired person fact leaves no active fact, so only a person retires or replaces it. Re-assertion by AI after a person retire is out of scope.
- **Errors:** non-uuid `:id` 404 before any query; body not JSON, `object` missing, not a string, empty after trim or over 1000 characters 400 `invalid_fact`; subject deleted meanwhile 404; no session 401; viewer 403; database failure 503 `unavailable` with no object text in the body or logs.
- Rule 9: routes live in `memory` (`corrections.routes.ts`), exported through `index.ts`, mounted in `app.ts` next to the evidence routes. Both routes declare the member role so the role-declaration check in `app.ts` passes.

## Access

- Read: any member; `facts_select` RLS (#173).
- Write: member or admin through these routes only, as `mycrm_app` with the workspace and actor set; the audit trigger (ADR-0010) records the actor on each insert and update.
- Filter: `workspace_id` by RLS plus the fact id.
- Volume: single row by id.
- Access columns: none changed.

## Data model

None. Uses `facts` (owner `memory`); no column, grant or retention change.

## Contracts

New routes only; `FactView` is returned as it is today. No device API or extension impact.

## Failure modes

- Any database error rolls the transaction back, so the old fact stays active: 503, object never in the error.
- No actor set: `memory_unavailable` (MEM-09), 503.

## Alternatives

- A `PATCH` that edits `object` in place: rejected, `mycrm_app` has no update grant on `object` and history would be lost.

## ADR impact

Follows ADR-0004 (a person's edit wins), ADR-0006 (retire, never delete), ADR-0010 (audited). No new ADR.

## Lead decisions

- MEM-32 concurrency (architect finding 1): the AI assert and the correction serialize on the advisory lock and the correction targets the fact by id. Correction first: the person fact stays and the AI assert returns `kept_person`. AI first: the correction answers 409 `fact_not_active`, writes nothing and the AI fact stays; the member sees the newer fact and can correct it again. Chosen over re-targeting the active fact because a member must never overwrite a fact they have not seen.
- Store refusals (finding 3): the correction uses `greatest(clock_timestamp(), active.valid_from)`, and any remaining `valid_from_before_current` or `conflict` maps to 409 `conflict`.
- A person's retire is not durable against a later AI assert; this stays out of scope and is a follow-up item in `NOTES.md`.
