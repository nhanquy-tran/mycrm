# Design: field locks

## Decisions a builder could get wrong

- **The lock is a read-time rule, not a write block.** A field is locked when `person_edits` has a row for it. `getWinningValue` picks the winner in one SQL query; `insertValue` is unchanged and still appends AI values to `field_values`. No count-then-write check, so a race between an edit and an AI write cannot lose the person's value.
- **Winner order:** the newest `person_edits` row by `(created_at desc, id desc)` wins over every AI value, whatever its time or confidence. With no person edit, the newest `field_values` row by `(created_at desc, id desc)` wins; write both keys in the `order by` even though #64's index orders by `created_at` only (the `id` tie-break runs on the few rows of one field). With neither, the result is `null`.
- **Clearing is an edit.** `value` is nullable in `person_edits`; a person who blanks a field locks it empty and the AI does not refill it. `WinningValue` says `source: 'person' | 'ai'` so a caller can tell an empty person value from "no value".
- **Editor comes from the actor, not the body.** `recordPersonEdit(workspaceId, input, actor)` requires `actor.kind === 'person'` with a uuid and stores `edited_by = actor.id`; `PersonEditInput` has no `workspace_id` or `edited_by`. `edited_by` references `users(id) on delete set null`, like every other user reference in the repo. Whether the person may edit (viewer refused) is the calling route's job, out of scope here.
- **Separate append-only table**, as decided in #64. `mycrm_app` gets select and insert only. `created_at` defaults to `clock_timestamp()` so two edits in one transaction still order.
- **Record delete removes person edits.** The migration runs `create or replace function evidence_delete_for_record()` (created by #96, owner: evidence). The builder copies the body from the newest migration on main that defines the function, not from #96's spec, because a later migration may have replaced it. #67 (spec PR #100, `review_items`) replaces it after this change. Keep every existing statement, including the `field_values` delete and #96's owner-bypass check (EVD-65), and add only `delete from public.person_edits` with the same filter (`workspace_id = old.workspace_id`, `record_table = tg_table_name`, `record_id = old.id`). Keep `security definer`, `set search_path = ''`, `revoke all ... from public` and no `execute` for `mycrm_app`. The `person_edits` audit trigger is `after insert or update or delete`, so each deleted edit is audited with the record delete's actor. If that delete fails, the record delete rolls back.
- **Reuse `RECORD_TABLES`** from the evidence store (#64); do not redefine the list.
- **Validate before taking a connection:** non-uuid `workspaceId` or `record_id`, blank `field`, `record_table` outside `RECORD_TABLES`, or an actor that is not a person reject before any query. `workspaceId` goes to `withWorkspace` from `../workspaces` only.
- **Fail closed on read:** if `getWinningValue` cannot read `person_edits`, it rejects; it never falls back to the AI value, which could expose a value a person replaced.

## Data model

`NNNN` = the next free number on main; tenant column `workspace_id`; app role `mycrm_app`.

```sql
-- owner: evidence
create table person_edits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  record_table text not null check (length(btrim(record_table)) > 0),
  record_id uuid not null,
  field text not null check (length(btrim(field)) > 0),
  value text,
  edited_by uuid references users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
create index person_edits_record_field_time
  on person_edits (workspace_id, record_table, record_id, field, created_at desc, id desc);
```

- Enable and force RLS; select and insert policies with `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; `grant select, insert on person_edits to mycrm_app`; no update or delete policy or grant. Audit trigger `audit_row_change('id', 'workspace_id')`. Isolation-harness fixture added.
- `edited_by` is nullable with `on delete set null` (as in 0005, 0008, 0009, 0011): deleting a user keeps the edit, its value and the lock, and drops only the identity. The set-null is a foreign-key action run by the database, not an app update (no update grant), and the audit trigger records it. `recordPersonEdit` always sets it from the actor. Retention: rows live as long as their record (deleted with it, below) and their workspace (`on delete cascade`).
- Record delete: no FK to the record (polymorphic, as in #64). The record's rows are deleted by `evidence_delete_for_record()` (extended here) when the record row is deleted. #96 attaches the trigger to `contacts`, `companies`, `deals`, `tasks` and `notes`, and the filter uses `tg_table_name`, so the delete covers all five. Today `person_edits` holds only `contacts` and `companies` rows (`RECORD_TABLES`). Widening that list later needs no change to this migration, and this change adds no triggers. A person edit holds a value the person typed (phone, email), which is personal data, so it must not outlive the record. `mycrm_app` gets no delete grant or policy. As in #96, the definer function deletes only while its owner bypasses RLS (`docs/platform-notes.md`).
- Existing rows: none.

## Access

- Read: any workspace member through the store; RLS select policy limits rows to `app.workspace_id`.
- Write: only `recordPersonEdit`, as the person actor; RLS insert `with check` keeps writes in the workspace. Delete: only `evidence_delete_for_record()` when the record is deleted. The `edited_by` set-null on user delete is a foreign-key action.
- Filter: every query runs under `withWorkspace`; `getWinningValue` adds `record_table`, `record_id`, `field`.
- Volume: the winner is chosen in SQL with `order by ... limit 1` per table; no read can pass 1000 rows.
- Access columns: `workspace_id` (from context, not editable) and `edited_by` (set from the actor, not caller input, not editable after insert since there is no update grant).

## Contracts

- `index.ts` also exports types `PersonEditInput` and `WinningValue` (`{ value: string | null; source: 'person' | 'ai'; createdAt: string; editedBy?: string | null; evidence fields for source 'ai' }`; `editedBy` is set only for source `person` and is `null` when the editor's user was deleted). No `packages/shared` type, no device or extension contract.

## Failure modes

- Invalid input or non-person actor: rejected before any query; no row, no audit event.
- Database failure in `recordPersonEdit` or `getWinningValue`: transaction rolls back and the call rejects; no fallback to an AI value.
- Cross-workspace insert: refused by RLS (42501). Update or delete by `mycrm_app`: refused (42501).
- Unknown `edited_by` user: foreign-key error (23503), no row.
- Record delete: if deleting the record's `person_edits` rows or their audit rows fails, the whole record delete rolls back (record, evidence and edits all stay).

## Alternatives

- Make `insertValue` refuse AI writes to a locked field: needs a check-then-insert (race) and loses history ADR-0004 wants; rejected.
- A `locked` flag on the record column: records do not exist yet and the flag cannot say whose edit or when; the edit row is the lock.
- A `source_type = 'person'` row in `field_values`: rejected in #64 (keeps its evidence constraints unconditional).

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0004 (a person's edit wins; full history kept) and ADR-0010 (audited append-only). No new ADR: ordinary tenant data, no identifier hashing.
- Overlap with #96 (spec PR #99, record delete): #96 creates `evidence_delete_for_record()` for `field_values`; this change builds after it and replaces the function to also delete `person_edits`. Hence `Depends on: #64, #96`. #67 (spec PR #100) depends on #65 and builds after it: #67 rebuilds `evidence_delete_for_record()` from this change's migration and keeps the `person_edits` delete. EVD-29 checks that the `field_values` delete survives. #64 owns `field_values`, which this change does not alter.
