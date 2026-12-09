# Design: person correction

## Decisions a builder could get wrong

- **Correct = `assertFact` with source `person`.** `correctFact` reads the fact by id, then calls the existing assert path (same transaction, same advisory lock on workspace, subject, predicate) with the fact's subject and predicate, the new trimmed object, source `person` and the session user as actor. It adds no second write path; MEM-03 and MEM-05 do the retiring and ranking. Outcome `created` or `retired_previous` answers 200 with the new fact; `unchanged` (same object) answers 200 with the existing fact and writes nothing.
- **Only an active fact can be corrected or retired.** Read the row by id under RLS; missing or another workspace's: 404 `fact_not_found`; `retired_at` set: 409 `fact_not_active`. After taking the advisory lock, re-check the row is still active, so a race with another correction answers 409 rather than a second change.
- **Retire** sets `valid_to = greatest(clock_timestamp(), valid_from)` and `retired_at = now()` `where id = $1 and retired_at is null`; zero rows means 409. No new row; nothing is deleted (ADR-0006).
- **AI cannot undo a person.** Already true in `assertFact` (MEM-05: `kept_person`); a retired person fact leaves no active fact, so only a person retires or replaces it. Re-assertion by AI after a person retire is out of scope.
- **Errors:** non-uuid `:id` 404 before any query; body not JSON, `object` missing, not a string, empty after trim or over 1000 characters 400 `invalid_fact`; subject deleted meanwhile 404; no session 401; viewer 403; database failure 503 `unavailable` with no object text in the body or logs.
- Rule 9: routes live in `memory`, exported through `index.ts`, mounted in `app.ts` next to `evidenceRoutes`.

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
