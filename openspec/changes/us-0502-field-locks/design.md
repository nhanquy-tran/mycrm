# Design: field locks

## Decisions a builder could get wrong

- **The lock is a read-time rule, not a write block.** A field is locked when `person_edits` has a row for it. `getWinningValue` picks the winner in one SQL query; `insertValue` is unchanged and still appends AI values to `field_values`. No count-then-write check, so a race between an edit and an AI write cannot lose the person's value.
- **Winner order:** the newest `person_edits` row by `(created_at desc, id desc)` wins over every AI value, whatever its time or confidence. With no person edit, the newest `field_values` row by `(created_at desc, id desc)` wins. With neither, the result is `null`.
- **Clearing is an edit.** `value` is nullable in `person_edits`; a person who blanks a field locks it empty and the AI does not refill it. `WinningValue` says `source: 'person' | 'ai'` so a caller can tell an empty person value from "no value".
- **Editor comes from the actor, not the body.** `recordPersonEdit(workspaceId, input, actor)` requires `actor.kind === 'person'` with a uuid and stores `edited_by = actor.id`; `PersonEditInput` has no `workspace_id` or `edited_by`. `edited_by` references `users(id)`. Whether the person may edit (viewer refused) is the calling route's job, out of scope here.
- **Separate append-only table**, as decided in #64. `mycrm_app` gets select and insert only. `created_at` defaults to `clock_timestamp()` so two edits in one transaction still order.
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
  edited_by uuid not null references users(id),
  created_at timestamptz not null default clock_timestamp()
);
create index person_edits_record_field_time
  on person_edits (workspace_id, record_table, record_id, field, created_at desc, id desc);
```

- Enable and force RLS; select and insert policies with `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; `grant select, insert on person_edits to mycrm_app`; no update or delete policy or grant. Audit trigger `audit_row_change('id', 'workspace_id')`. Isolation-harness fixture added.
- `edited_by` has no `on delete` action: a user row is not deleted while edits reference it (users are removed with their workspace by the workspaces capability, which cascades `person_edits` first via `workspace_id`). Retention: rows live with the workspace.
- Record delete: same deliberate gap as `field_values` in #64 (no FK to the record, no delete grant); the GDPR tooling item adds the delete path for both tables. A person edit holds a value the person typed, which can be personal data.
- Existing rows: none.

## Access

- Read: any workspace member through the store; RLS select policy limits rows to `app.workspace_id`.
- Write: only `recordPersonEdit`, as the person actor; RLS insert `with check` keeps writes in the workspace.
- Filter: every query runs under `withWorkspace`; `getWinningValue` adds `record_table`, `record_id`, `field`.
- Volume: the winner is chosen in SQL with `order by ... limit 1` per table; no read can pass 1000 rows.
- Access columns: `workspace_id` (from context, not editable) and `edited_by` (set from the actor, not caller input, not editable after insert since there is no update grant).

## Contracts

- `index.ts` also exports types `PersonEditInput` and `WinningValue` (`{ value: string | null; source: 'person' | 'ai'; createdAt: string; editedBy?: string; evidence fields for source 'ai' }`). No `packages/shared` type, no device or extension contract.

## Failure modes

- Invalid input or non-person actor: rejected before any query; no row, no audit event.
- Database failure in `recordPersonEdit` or `getWinningValue`: transaction rolls back and the call rejects; no fallback to an AI value.
- Cross-workspace insert: refused by RLS (42501). Update or delete by `mycrm_app`: refused (42501).
- Unknown `edited_by` user: foreign-key error (23503), no row.

## Alternatives

- Make `insertValue` refuse AI writes to a locked field: needs a check-then-insert (race) and loses history ADR-0004 wants; rejected.
- A `locked` flag on the record column: records do not exist yet and the flag cannot say whose edit or when; the edit row is the lock.
- A `source_type = 'person'` row in `field_values`: rejected in #64 (keeps its evidence constraints unconditional).

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0004 (a person's edit wins; full history kept) and ADR-0010 (audited append-only). No new ADR: ordinary tenant data, no identifier hashing.
- No overlap with other open changes: #64 owns `field_values`; this change adds a table and store functions only, so order beyond `Depends on: #64` does not matter.
