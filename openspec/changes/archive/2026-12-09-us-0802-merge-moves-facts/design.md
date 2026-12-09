# Design: a contact merge moves the removed contact's facts

Terms: K is the kept (older) contact, D the removed one. "Current" means `retired_at is null`.

## Lead decisions

- When a merge suggestion is accepted (#75, change us-0402-merge-suggestions), facts with source `person` on D move to K in the same transaction. A current person fact that duplicates one already on K retires the older of the two (ADR-0006: nothing is deleted).
- AI facts of D are removed together with its evidence, exactly as for a record delete (ADR-0004 and ENT-35 stand). K's AI facts are re-derived later by extraction (#174) from the mail items, which remain.
- The move goes through an export of the memory capability, called from the entity-resolution merge path.
- The us-0801 grants allow no update of `subject_id`, so this change's migration adds the minimal column grant `update (subject_id)` on `facts` to `mycrm_app`.

## Decisions a builder could get wrong

- **Where it is called**: in `accept` of `merge-routes.ts`, after the `update merge_suggestions ... 'accepted'` and before the records merge (`mergeContacts`) deletes D. Import only from `apps/api/src/capabilities/memory/index.ts` (rule 9). Never rely on the delete trigger to keep a fact: the trigger deletes whatever is still on D, which after the move is only D's `ai` facts.
- **Algorithm of `moveContactFacts(fromId, toId)`** (memory's in-transaction store, the caller's client and actor):
  1. Refuse `fromId = toId` or a non-uuid id with `invalid_fact`. Lock both contacts with `select id from contacts where id = any($1) order by id for update` (the same order the accept path uses, so re-locking is a no-op); fewer than two rows is `subject_not_found`.
  2. For each predicate where D has a current `person` fact P and K has a current fact F, pick the loser: F if F is `ai` (a person wins, MEM-05); otherwise the older of P and F by `(valid_from, recorded_at, id)`. Equal objects follow the same rule. Retire the loser with `valid_to = greatest(loser.valid_from, winner.valid_from)`, `retired_at = now()`, guarded by `retired_at is null`.
  3. `update facts set subject_id = $toId where subject_type = 'contacts' and subject_id = $fromId and source = 'person'`. This moves active and retired person facts; their predicate, object, source, valid time and `recorded_at` do not change.
  4. Return counts (moved, retired) for the caller to ignore or log; never the objects.
- **Retired history may overlap in valid time** after a move (D and K each had their own history for one predicate). The as-of query then returns both contacts' facts for that date; the one-current-fact rule still holds. This is accepted and tested (MEM-63).
- **No advisory lock**: the move relies on the `for update` locks on both contacts. The us-0801 assert takes its advisory key and then `for share` on the subject; taking the advisory key here while holding the row lock could deadlock with such an assert. A concurrent assert on K or D therefore waits for the merge; on D it then answers `subject_not_found`, on K it sees the moved facts. The partial unique index stays the backstop (23505 is `conflict`).
- **Audit**: each retire and each re-point is an audited update of `facts` with the accepting member as actor (set by the accept route's transaction); audit rows hold ids and column names, never the object (ADR-0010).
- **Order with us-1003**: that change moves custom values inside the records merge, before the delete. Both moves run before the delete and touch different tables, so their order does not matter.

## Data model

No new table or column. Migration `NNNN_memory_facts_move.sql` (next free number on main, comment that the grant belongs to `memory`): `grant update (subject_id) on facts to mycrm_app;`. The existing `facts` update policy (`app.workspace_id`, using and with check) still limits the update to the workspace; `workspace_id`, `subject_type`, `predicate`, `object`, `source` and `evidence_id` stay without an update grant. No delete grant. Retention unchanged: a fact lives as long as its subject. Existing rows: none (no writer yet).

## Access

- Read: workspace members, by the `facts_select` policy (unchanged).
- Write: `mycrm_app` under the workspace update policy; only `memory` writes `facts` (rule 9), and only the move updates `subject_id`.
- Filter: every statement filters `subject_type = 'contacts'` and `subject_id = fromId` (or the predicate's two facts) under RLS on `workspace_id`.
- Volume: per-contact statements with no row limit needed (set-based update, no read returned to the client); no table-wide aggregate.
- Access columns: `workspace_id` decides access and has no update grant, so a moved fact cannot leave its workspace; `subject_id` is not an access column (it never widens who can read a row).

## Contracts

New export `moveContactFacts` from the memory `index.ts`; no shared package change, no route, no response change. The accept route still answers 200 with `keepId`, or 503 `unavailable` when the move fails. Errors carry codes only: `invalid_fact`, `subject_not_found`, `conflict`, `memory_unavailable`.

## Failure modes

- Any database error in the move (lock, retire, re-point, audit actor missing): thrown, the accept transaction rolls back, the route answers 503 (ENT-39), the suggestion stays pending and both contacts keep their facts.
- 23505 on the one-current-fact index (a race the row locks should prevent): `conflict`, same rollback.
- Contact missing or in another workspace: `subject_not_found`, rollback; RLS hides other workspaces.
- No tenant set: RLS shows no contacts, so the lock finds none and the move refuses.

## Alternatives

- Insert retired copies on K and let D's originals be deleted (the QUESTIONS.md option 1): keeps grants unchanged but loses the audit link between a fact and its history; rejected by the lead in favour of a move.
- Copy or re-parent D's evidence so AI facts can move too: changes ENT-35 and the evidence capability, and copies could win field values; rejected (Lead decisions).
- A `security definer` function for the re-point: hides the write from the column grant and needs an RLS-bypass owner; a column grant is smaller.

## ADR impact

Follows ADR-0004 (AI facts never outlive their evidence; a person wins), ADR-0006 (append-only: losers are retired, nothing is deleted by the move), ADR-0010 (every change audited) and ADR-0001 (workspace RLS). No new ADR. MEM-01 of us-0801 lists the `facts` grants; it gains `update (subject_id)` when this change is archived (NOTES.md).
