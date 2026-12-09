# Design: evidence ledger

## Decisions a builder could get wrong

- **The database refuses evidence-less values, not just the caller.** `quote`, `model`, `task`, `confidence`, `source_type` and `source_id` are `not null`, `confidence` is in `[0,1]` and `source_type` is one of `message`, `event`, `transcript`, `note`. A missing or blank piece of evidence must fail the insert in the database, per ADR-0004.
- **`workspace_id` never comes from caller input.** `insertValue` runs inside `withWorkspace` and takes the tenant from the workspace context; the RLS `with check` stops a row landing in another workspace. `id` is `gen_random_uuid()`, generated in SQL.
- **The ledger is append-only.** `mycrm_app` gets only `select` and `insert`; there is no update or delete policy or grant, so a value's history is never rewritten. History and the winning value (US-0502, US-0503) build on this.
- **No foreign key to the record.** A value targets `(record_table, record_id, field)`; `record_table` names the records table (`contacts`, `companies`) and `record_id` its row. The target is polymorphic across tables that do not all exist yet, so there is no FK; cross-tenant safety comes from RLS, and a dangling reference reads back nothing.
- **This table is the AI ledger only; person edits get their own table in US-0502.** ADR-0004 keeps a person's edit in the value history with source `person`. `field_values` holds AI-written values only, so the evidence constraints stay unconditional and no later migration loosens them. US-0502 adds a person-edit table (source `person`, the editing user, no quote, model or confidence) and the winning-value view; US-0503 reads the history as the union of both tables, newest first. `insertValue` writes AI values only.
- **The workspace id is an argument, never part of the value.** `insertValue(workspaceId, input, actor?)` and `listValues(workspaceId, { recordTable, recordId, field })` pass `workspaceId` to `withWorkspace(pool, workspaceId, fn, actor)`, imported only from `../workspaces` (its `index.ts`). `EvidenceInput` has no `workspace_id`; the row's tenant is set in SQL from `current_setting('app.workspace_id')`.
- **`confidence` is returned as a number.** `pg` returns `numeric` as a string; `listValues` converts it with `Number(...)` so `EvidenceView.confidence` is a `number`.
- **The quote span is the quote text.** ADR-0004's "quote span" is stored as the quoted text in `quote`; character offsets into the source are not stored in this change (the popover shows the quote, not a highlight). A later change that needs a highlight adds nullable offset columns.
- **`record_table` stays free text in SQL.** Records tables arrive over several changes (`contacts`, `companies`, later `deals`); a check listing them would need a constraint change each time. The store accepts only the names in an exported `RECORD_TABLES` list (`contacts`, `companies`) and rejects others before any query.
- **Validate before taking a connection.** `insertValue` rejects a missing or blank evidence field and a non-uuid `record_id` before calling the pool, so a bad call never queries and never writes.
- **Writes carry the actor.** `insertValue` passes an actor (default `{ kind: "system", id: null }`) to `withWorkspace` so the ADR-0010 trigger audits the insert; the audit coverage test fails without the trigger.

## Data model

`packages/db/migrations/NNNN_field_values.sql` (`NNNN` = the next free number on main; tenant column `workspace_id`, app role `mycrm_app`):

```sql
-- owner: evidence
create table field_values (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  record_table text not null check (length(btrim(record_table)) > 0),
  record_id uuid not null,
  field text not null check (length(btrim(field)) > 0),
  value text,
  source_type text not null check (source_type in ('message', 'event', 'transcript', 'note')),
  source_id text not null check (length(btrim(source_id)) > 0),
  quote text not null check (length(btrim(quote)) > 0),
  model text not null check (length(btrim(model)) > 0),
  task text not null check (length(btrim(task)) > 0),
  confidence numeric not null check (confidence >= 0 and confidence <= 1),
  created_at timestamptz not null default now()
);
create index field_values_record_field_time
  on field_values (workspace_id, record_table, record_id, field, created_at desc);
```

- `enable` and `force` RLS; select and insert policies only, `using`/`with check` = `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; `grant select, insert on field_values to mycrm_app`. No update or delete policy or grant.
- ADR-0010 audit trigger `audit_row_change('id', 'workspace_id')`.
- Retention: rows live with the workspace (`on delete cascade`); there is no per-row delete. Existing rows: none (new table).
- Record delete: deleting a contact or company (US-0601) leaves its `field_values` rows in place; there is no foreign key and `mycrm_app` has no delete grant, so the ledger stays append-only. This is a deliberate gap: those rows can hold quotes from mail (personal data) until the workspace is deleted. Nothing writes values yet (capture, US-0304, is the first writer), so no such rows exist when this ships. The "GDPR request tooling and retention" item (`docs/product/feature-map.yml`, `later`) must add the delete path: an audited `security definer` function with `search_path = ''` that deletes one record's rows in the caller's workspace, called from record delete. The owner may bring that forward before capture writes real mail quotes.

## Access

- Read: any workspace member through the store's `listValues` (a later route or page calls it); the RLS select policy limits rows to `app.workspace_id`.
- Write: only the store's `insertValue`, as actor `system` (or the caller's actor); the RLS insert `with check` keeps writes inside the workspace and the `not null`/`check` constraints refuse evidence-less values.
- Filter: every query runs under `withWorkspace`; `listValues` adds `record_table`, `record_id` and `field` to the RLS-scoped read.
- Volume: a read is scoped to one record field and ordered newest first in SQL; a field holds a handful of values, so it cannot pass 1000 rows in this change (the winning-value view is US-0502).
- Access columns: `workspace_id` (from the workspace context, never caller input and not changeable); `record_table`, `record_id` and `field` name the target and are supplied by the caller, not access-deciding.

## Contracts

- `apps/api/src/capabilities/evidence/index.ts` exports `pgEvidenceStore`, `RECORD_TABLES` and the types `EvidenceStore`, `EvidenceInput` and `EvidenceView` for future consumers (capture writes, the popover reads). `EvidenceStore` is `{ insertValue(workspaceId, input, actor?): Promise<EvidenceView>; listValues(workspaceId, { recordTable, recordId, field }): Promise<EvidenceView[]> }`; `EvidenceView.confidence` is a `number` and `createdAt` an ISO string. No `packages/shared` type and no device or extension contract in this change.
- The store never calls a model: `model`, `confidence`, `quote`, `task`, `source_type` and `source_id` are input the caller obtained from the AI router's result (ADR-0007). No model SDK is imported outside `packages/ai`.

## Failure modes

- A missing or blank evidence field (`quote`, `model`, `task`, `confidence`, `source_type`, `source_id`), a `record_table` outside `RECORD_TABLES` or a non-uuid `workspaceId`: `insertValue` rejects before any query, and the database `not null`/`check` constraints refuse the insert if it ever reaches SQL; no row and no audit event.
- `confidence` outside `[0,1]` or `source_type` not in the four kinds: the database check refuses the insert (SQLSTATE 23514); no row.
- Database failure during `insertValue` or `listValues`: the transaction rolls back and the store rejects; nothing is half-written.
- A cross-workspace insert: the RLS `with check` refuses it with 42501, so a caller cannot write another workspace's row.
- Update or delete by `mycrm_app`: refused (42501) — the ledger is append-only.

## Alternatives

- One `evidence` table keyed only by `record_id` (no `record_table` or `field`): smaller, but records are polymorphic (`contacts`, `companies`, later `deals`), so the target must name its table and field or the "why?" lookup cannot find the value's place.
- A single JSON evidence column on each record table: less SQL, but history, the winning value and the confidence threshold all need the ledger as rows, and ADR-0004 names a ledger, not columns.
- Relying on the caller to validate evidence in code: rejected — ADR-0004 requires the database to refuse an evidence-less value (fail closed).

- Person edits as `source_type = 'person'` rows in `field_values`, with the evidence columns nullable under a conditional check: one table, but the constraint that refuses evidence-less AI values becomes conditional, and no code writes person rows in this change. A separate person-edit table in US-0502 keeps this table's constraints simple.
- Deleting a record's ledger rows on record delete now: needs a delete path into an append-only table and a cross-capability call from records; left to the GDPR tooling item (Data model, Record delete).

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0004 (every AI-written value carries evidence; the database refuses one without it; person edits and the shared history come in US-0502 and US-0503 as described under Decisions) and ADR-0010 (audited append-only writes).
- No new ADR: `field_values` stores ordinary tenant data — the value, its quote and model. `source_id` is a provider message/event id, not a secret, so the keyed-HMAC rule does not apply.
