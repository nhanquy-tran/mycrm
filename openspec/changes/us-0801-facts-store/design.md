# Design: facts store

## Decisions a builder could get wrong

- **Table `facts`**: `id`, `workspace_id`, `subject_type` (`contacts`|`companies`|`deals`, check), `subject_id uuid`, `predicate` (trimmed, lower-cased, non-empty), `object` (trimmed, non-empty text), `valid_from timestamptz not null`, `valid_to` null, `recorded_at default now()`, `retired_at` null, `source` (`person`|`ai`), `evidence_id uuid` null, `actor_id` null. Checks: `valid_to is null or valid_to >= valid_from`; `(valid_to is null) = (retired_at is null)`; `source = 'person' or evidence_id is not null` (ADR-0004). No foreign key on `subject_id` (polymorphic) or on `evidence_id`.
- **Evidence for AI facts** must be a `field_values` row of the same workspace: the store reads it in the same transaction and rejects with `evidence_required` otherwise. A person fact has no evidence and records `actor_id`.
- **One active fact per subject and predicate**: partial unique index on `(workspace_id, subject_type, subject_id, predicate) where retired_at is null`. The store takes `pg_advisory_xact_lock` on a hash of that key before reading, so concurrent asserts serialise; the index is the backstop and a 23505 maps to `conflict` (MEM-06).
- **Subject must exist**: the store runs `select 1 from <table> where id = $1 for share` (table from the allowlist, never interpolated from input) and answers `subject_not_found` otherwise; `for share` stops a concurrent record delete between check and insert.
- **Assert algorithm** (one transaction, as the workspace): lock; load the active fact; if none, insert. Same object: return the existing fact unchanged (`outcome: "unchanged"`, so a retry is idempotent). Different object: if the active fact is `person` and the new one is `ai`, write nothing and return `outcome: "kept_person"`; else if the new `valid_from` is before the active `valid_from`, throw `valid_from_before_current`; else `update ... set valid_to = new.valid_from, retired_at = now() where id = $1 and retired_at is null` (the guard), then insert. `valid_from` defaults to now; a value more than 1 minute in the future is `invalid_fact`. Intervals of one subject and predicate never overlap.
- **As-of query**: `valid_from <= $asOf and (valid_to is null or valid_to > $asOf)`, ordered by `(valid_from, id)`; retired facts count when the date falls in their valid interval. An invalid date throws `invalid_as_of`. Subject-scoped, with a hard limit of 200.
- **Update grant is column-level**: `mycrm_app` gets `select, insert` and `update (valid_to, retired_at)` only; no delete grant or policy. Subject, predicate, object, source and evidence never change (ADR-0006).
- **Delete path** copies migration 0020: `memory_delete_for_subject()` is `security definer`, `search_path = ''`, qualified names; it checks that its owner bypasses RLS (else raises 42501 so the record delete rolls back), deletes where `workspace_id = old.workspace_id and subject_type = tg_table_name and subject_id = old.id`, and is revoked from public. The migration comments that the function is owned by `memory` while the tables are owned by `records`. The audit trigger fires on delete with the actor from `app.actor_kind` / `app.actor_id`. A fact that cites another record's evidence keeps pointing at it (no foreign key); the fact dies with its own subject.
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
- Evidence or subject lookup fails: the assert is refused (fail closed), never written unchecked.
- Owner without RLS bypass: the delete trigger raises 42501 and the record delete rolls back, as for evidence.
- No tenant set: RLS shows no rows and rejects inserts.
- Empty or null object or predicate: `invalid_fact`, nothing written.

## Alternatives

- Overwrite a column on the record: loses history, contradicts ADR-0006.
- A foreign key per records table with `on delete cascade`: polymorphic subject and no audited delete path; rejected as in #96.
- Multi-valued predicates now: not needed for US-0801; a later change can relax the partial unique index.

## ADR impact

Follows ADR-0001 (tenant RLS), ADR-0004 (AI facts need evidence, person wins), ADR-0006 (bi-temporal, append-only) and ADR-0010 (audited). No new ADR.
