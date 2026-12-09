# Questions: US-0802 merge moves facts (#199)

Requirement IDs: MEM-60..69. No proposal is written yet: one point decides the design and cannot be settled from the specs, because two accepted rules collide.

## The conflict

- **ADR-0006 and the issue:** a merge must lose no fact. Facts of the removed contact D move to the kept contact K.
- **ADR-0004 and US-0801 (MEM-02):** an `ai` fact must cite an evidence row (`field_values`) of its own subject. Today `evidence_id` has no foreign key, and the check lives only in `assertFact`.
- **ENT-35:** a merge deletes D's evidence rows with D, and K's values and evidence MUST NOT change.
- **Grants:** `field_values` is insert-only for `mycrm_app` (0013), and `facts` allows no update of `subject_id` (MEM-01). A fact cannot be re-pointed. A move is therefore an insert of a copy on K (append-only), and the original is deleted with D by the `memory_delete_for_subject()` trigger.

So a moved `ai` fact would cite evidence that the same transaction deletes. A moved `person` fact has no evidence and has no problem.

## Options

1. **Retire moved AI facts as history (recommended).** `person` facts are copied to K and stay active. Each `ai` fact is copied as a retired fact (`valid_to = now`, `retired_at = now`, same `valid_from`, `source`, object, and the original `evidence_id`), so as-of queries still show what was believed. The evidence reference of a retired fact may dangle, as the evidence is deleted with D. No active AI fact is left without evidence, and K's values and evidence do not change. Cost: D's current AI facts stop being current on K; the next extraction (#174) re-asserts them with fresh evidence.
2. **Copy the cited evidence to K.** Needs a new `evidence` export that inserts copies of D's cited `field_values` rows as K's. The copies could become K's winning value for a field (latest `created_at`), which breaks ENT-35 unless the copies are back-dated and excluded from winner selection. A change to the evidence capability and to ENT-35, so too large for this item.
3. **Re-parent the evidence to K.** Needs an update grant on `field_values.record_id`, with the same winner problem as option 2.

## Rules the spec would use under any option

- A `memory` export `moveFacts(client, { fromId, toId })` for subject type `contacts`, called by the merge in `entities.ts` (`mergeContacts`) in the same transaction, before `delete from contacts`; it never relies on the delete trigger to preserve a fact.
- Conflict on the one-active-fact index (K and D both have an active fact for one predicate): the fact with the later `valid_from` stays active, the other is copied retired with `valid_to` = the winner's `valid_from` (a `person` fact beats an `ai` fact regardless of date, ADR-0004); identical objects collapse by retiring the older one. Nothing is deleted except by the delete trigger.
- Idempotent: the move locks with the same advisory key as `assertFact`, and an already retired copy is not duplicated.
- Fail closed: any failure of the move rolls back the whole merge (`merge_failed` 503 through the existing ENT-39 path); the audit actor is the member who accepted.
- Scenarios (about 8): both-contacts facts, person vs ai conflict, equal objects, retired history kept, as-of query on K after the merge, concurrent merge and assert, failure rolls back, cross-workspace isolation.
- Touches: `entity-resolution`, `memory`, `apps/api/src/capabilities/records/entities.ts`, `apps/api/src/capabilities/memory/index.ts`. Depends on #173 (the facts store; its `memory` capability does not exist on main yet) and #75.

## Docs to update

- `docs/platform-notes.md`: nothing new if option 1 is chosen.

## Question for the lead

Choose option 1, 2 or 3 (option 1 is recommended). With an answer, the spec writer produces the full change in one pass.
