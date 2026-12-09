# Design: facts store

## Decisions a builder could get wrong

- **Table `facts`**: `id`, `workspace_id`, `subject_type` (`contacts`|`companies`|`deals`, check), `subject_id uuid`, `predicate` (trimmed, lower-cased, non-empty), `object` (trimmed, non-empty text), `valid_from timestamptz not null`, `valid_to` null, `recorded_at default now()`, `retired_at` null, `source` (`person`|`ai`), `evidence_id uuid` null, `actor_id` null. Checks: `valid_to is null or valid_to >= valid_from`; `(valid_to is null) = (retired_at is null)`; `source = 'person' or evidence_id is not null` (ADR-0004). No foreign key on `subject_id` (polymorphic) or on `evidence_id`.
- **Evidence for AI facts** must be a `field_values` row of the same workspace whose `record_table` and `record_id` equal the fact's `subject_type` and `subject_id`: the store reads it in the same transaction (`for share`) and rejects with `evidence_required` otherwise. The evidence and the fact then belong to one record and are deleted together by that record's delete (migration 0020 and the trigger below), so an active AI fact never points at evidence that is gone (ADR-0004). A person fact has no evidence and records `actor_id`.
- **One active fact per subject and predicate**: partial unique index on `(workspace_id, subject_type, subject_id, predicate) where retired_at is null`. The store takes `pg_advisory_xact_lock` on a hash of that key before reading, so concurrent asserts serialise; the index is the backstop and a 23505 maps to `conflict` (MEM-06).
- **Subject must exist**: the store runs `select 1 from <table> where id = $1 for share` (table from the allowlist, never interpolated from input) and answers `subject_not_found` otherwise; `for share` stops a concurrent record delete between check and insert. `for share` needs the UPDATE privilege and a matching UPDATE policy; `mycrm_app` has both on `contacts`, `companies` (0012) and `deals` (0015), and the MEM-02 DB test runs as `mycrm_app` to prove it.
- **Audit actor**: the audit trigger raises P0001 `audit actor not set` for `mycrm_app` when `app.actor_kind` is unset (0007). The store takes the actor (`person` with the member id, or `agent`/`system`) as input and sets `app.actor_kind` and `app.actor_id` with `set_config(..., true)` in its own transaction, as callers of the transaction helper already do; a missing actor or that P0001 is thrown as `memory_unavailable` and nothing is written (MEM-09).
- **Assert algorithm** (one transaction, as the workspace): lock; load the active fact; if none, insert. Same object: return the existing fact unchanged (`outcome: "unchanged"`, so a retry is idempotent). Different object: if the active fact is `person` and the new one is `ai`, write nothing and return `outcome: "kept_person"`; else if the new `valid_from` is before the active `valid_from`, throw `valid_from_before_current`; else `update ... set valid_to = new.valid_from, retired_at = now() where id = $1 and retired_at is null` (the guard), then insert. `valid_from` defaults to now; a value more than 1 minute in the future is `invalid_fact`. Intervals of one subject and predicate never overlap.
- **As-of query**: `valid_from <= $asOf and (valid_to is null or valid_to > $asOf)`, ordered by `(valid_from, id)`; retired facts count when the date falls in their valid interval. An invalid date throws `invalid_as_of`. Subject-scoped, with a hard limit of 200.
- **Update grant is column-level**: `mycrm_app` gets `select, insert` and `update (valid_to, retired_at)` only; no delete grant or policy. Subject, predicate, object, source and evidence never change (ADR-0006).
- **Delete path** copies migration 0020: `memory_delete_for_subject()` is `security definer`, `search_path = ''`, qualified names; it checks that its owner bypasses RLS (else raises 42501 so the record delete rolls back), deletes where `workspace_id = old.workspace_id and subject_type = tg_table_name and subject_id = old.id`, and is revoked from public. The migration comments that the function is owned by `memory` while the tables are owned by `records`. The audit trigger fires on delete with the actor from `app.actor_kind` / `app.actor_id`. Because evidence must belong to the fact's own subject, the evidence cascade and this cascade remove both in the same record delete.
- **Privacy**: the object may contain personal data. It is never logged; audit rows hold ids and column names only (ADR-0010); errors carry codes, not values. Retention: a fact lives as long as its subject record.
- **Ownership**: only `memory` writes `facts` (rule 9); others import through `apps/api/src/capabilities/memory/index.ts`. Reads of `field_values` and the records tables are checks only.

## Data model

`facts` as above; owner `memory`; `workspace_id not null references workspaces(id) on delete cascade`; ENABLE and FORCE RLS with the `app.workspace_id` policy for select, insert and update; audit trigger `audit_row_change('id', 'workspace_id')` on insert, update and delete; index `(workspace_id, subject_type, subject_id, valid_from)` for as-of reads; fixture in the isolation harness. Existing rows: none.

## Access

- Read: workspace members, by the `facts_select` policy.
- Write: the store inserts and updates `valid_to`/`retired_at` as `mycrm_app` under the workspace policy; only the definer trigger deletes.
- Filter: every query filters `workspace_id` (RLS) and `subject_type`, `subject_id`.
- Volume: per-subject reads, limit 200; no table-wide aggregate.
- Access columns: `workspace_id`, `subject_type`, `subject_id` and `source` are insert-only (no update grant).

## Contracts

New exported types `FactInput`, `FactView` and `MemoryStore` from the memory `index.ts`; no shared package change, no device API, no extension impact. Errors are thrown with codes for a later route to map: `subject_not_found` 404, `invalid_fact` 400, `evidence_required` 400, `valid_from_before_current` 400, `invalid_as_of` 400, `conflict` 409, `memory_unavailable` 503. There are no routes in this item.

## Failure modes

- Any database error inside assert: the transaction rolls back, so the old fact is never retired without the new one written; thrown as `memory_unavailable`.
- Evidence or subject lookup fails, or the evidence belongs to another record: the assert is refused (fail closed, `evidence_required` / `subject_not_found`), never written unchecked.
- Audit actor not set: the audit trigger raises P0001, the transaction rolls back, thrown as `memory_unavailable`.
- Duplicate contacts merge: the records merge deletes the dropped contact, which would delete its facts. No caller writes facts yet; before the first writer (#174 or #176) lands, a follow-up must have the merge move facts through a function exported by `memory` (rule 9) with a rule for the one-active-fact index.
- Owner without RLS bypass: the delete trigger raises 42501 and the record delete rolls back, as for evidence.
- No tenant set: RLS shows no rows and rejects inserts.
- Empty or null object or predicate: `invalid_fact`, nothing written.

## Alternatives

- Overwrite a column on the record: loses history, contradicts ADR-0006.
- A foreign key per records table with `on delete cascade`: polymorphic subject and no audited delete path; rejected as in #96.
- Multi-valued predicates now: not needed for US-0801; a later change can relax the partial unique index.

- AI facts citing evidence of another record: would need a rule to retire or hold the fact when that record (and its evidence) is deleted; rejected, see Lead decisions.

## Lead decisions

- An `ai` fact may only cite evidence of its own subject (architect finding on #196). This is the safest reading of ADR-0004: no fact can outlive its evidence, and no extra cascade is needed. If AI extraction (#174) later needs cross-record citations, that change adds a retire-on-evidence-delete rule.
- Moving facts on contact merge is a follow-up before the first writer, not part of this item (records the architect's builder note; listed in NOTES.md).

## ADR impact

Follows ADR-0001 (tenant RLS), ADR-0004 (AI facts need evidence, person wins), ADR-0006 (bi-temporal, append-only) and ADR-0010 (audited). No new ADR.
