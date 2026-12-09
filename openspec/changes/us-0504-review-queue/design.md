# Design: review queue

## Decisions a builder could get wrong

- **Boundary:** confidence `>=` threshold is written, `<` is queued. 0.75 is written, 0.7499 is queued. Default threshold `DEFAULT_CONFIDENCE_THRESHOLD = 0.75`; `options.threshold` may only raise it: it must be a finite number in `[0.75, 1]`, so no caller can lower the bar and skip the queue until the workspace setting exists (ADR-0004).
- **Exactly one destination.** A value goes to the ledger or to the queue, never both and never neither. The write path calls `insertValue` (from #64) unchanged; the queue path inserts into `review_items`.
- **Same evidence rules for queued values.** A held value keeps its full evidence (`quote`, `model`, `task`, `confidence`, `source_type`, `source_id`) with the same `not null` and `check` constraints as `field_values`, so approving it later can write it to the ledger without inventing evidence. Validation runs before any query, once, for both paths (`confidence` must be a finite number in `[0,1]`, not `NaN`).
- **Empty fields:** `value` may be null (as in the ledger). A blank `quote` or other evidence field is rejected (nothing queued, nothing written); the caller records the rejection. No value is held forever for a missing field.
- **Idempotent queueing.** Unique index on `(workspace_id, record_table, record_id, field, source_type, source_id, task)` and `insert ... on conflict do nothing`. A retry or a race for the same source and task queues one row; the first value wins. The outcome says `duplicate: true` when the insert did nothing. The ledger path keeps #64's behaviour (no unique key).
- **No FK to the record or the ledger** (polymorphic target, as in #64). `workspace_id` comes from the workspace context, never from input; `id` is generated in SQL.
- **Append-only for now.** `mycrm_app` gets `select` and `insert` only. US-0702 adds `status` and the update/delete path when approve and reject exist.
- **Pagination:** `listReviewItems` orders by `(created_at desc, id desc)`; `limit` defaults to 50, maximum 100; the cursor is an opaque base64 of `(created_at, id)` and a malformed cursor rejects before any query; the next cursor is returned only when more rows exist. A cursor survives deletes because it is a position, not an offset.
- **HTTP mapping for the later route (US-0702):** malformed body or cursor 400, no session 401, role refusal 403, database failure 503. No route is added here.
- **Order vs #64, #96 and #65:** all touch `evidence` and `packages/db/migrations`; this one depends on all three, so it is built last (#65 replaces `evidence_delete_for_record()` to delete `person_edits`; this change replaces it after that). Take the migration number at build time. `index.ts`/`store.ts` edits may conflict textually with #98 (`person_edits`); no table clash.
- **Record delete removes held items.** #96's `evidence_delete_for_record()` deletes a record's `field_values`. This migration replaces it (`create or replace`, same `security definer`, `set search_path = ''`, fully qualified names, same revokes) so it also runs `delete from public.review_items where workspace_id = old.workspace_id and record_table = tg_table_name and record_id = old.id`, in the same trigger and transaction. It stays the only thing that deletes from either table; `mycrm_app` still has no delete grant. Take the current body of `evidence_delete_for_record()` on main at build time, keep its owner check and every existing delete (`field_values` from #96, `person_edits` from #65, and any later one) exactly, and add only the `review_items` delete.
- **Late writes:** there is no FK, so a `recordValue` for an already-deleted record would leave a held row (same as the ledger). Callers (capture US-0304) check the record exists first.
- **Unique key and resolution:** US-0702 decides whether resolved rows leave the unique key (for example a partial index on pending status).
- **`confidence` type:** `numeric` comes back from `pg` as a string; `listReviewItems` selects `confidence::float8` so `ReviewItemView.confidence` is a `number`.

## Data model

`packages/db/migrations/NNNN_review_items.sql` (`NNNN` = the next free number on main; tenant column `workspace_id`; app role `mycrm_app`):

```sql
-- owner: evidence
create table review_items (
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
create unique index review_items_source_key
  on review_items (workspace_id, record_table, record_id, field, source_type, source_id, task);
create index review_items_workspace_time on review_items (workspace_id, created_at desc, id desc);
```

- Enable and force RLS; select and insert policies with `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` as `using`/`with check`; `grant select, insert on review_items to mycrm_app`; no update or delete policy or grant.
- ADR-0010 audit trigger `audit_row_change('id', 'workspace_id')` (`after insert or update or delete`).
- `create or replace function evidence_delete_for_record()` adding the `review_items` delete (see Decisions); the delete triggers from #96 on `contacts`, `companies`, `deals`, `tasks` and `notes` are unchanged, so held items go with any of those records; the function's owner check (`rolsuper or rolbypassrls`, else 42501) and its existing deletes are kept (see Decisions).
- Retention: rows live with the workspace (`on delete cascade`). Held rows can hold mail quotes (personal data). Deleting a contact, company, deal, task or note deletes its held rows through `evidence_delete_for_record()` (EVD-49), audited by the ADR-0010 trigger, whose rows hold ids and column names, never the quote. US-0702 resolves items. Nothing writes items until capture ships. Existing rows: none (new table).

## Access

- Read: any workspace member through `listReviewItems` (a later route calls it); the select policy limits rows to `app.workspace_id`.
- Write: only `recordValue`, as the caller's actor (default `system`); the insert `with check` keeps rows in the workspace.
- Filter: every query runs in the workspace context; the RLS-scoped read is the caller's workspace.
- Volume: the queue can grow past 1000 rows; `listReviewItems` pages in SQL with a limit of at most 100 and never loads the whole queue.
- Access columns: `workspace_id` only (from the workspace context, not editable, no update grant).

## Contracts

- The evidence `index.ts` additionally exports `DEFAULT_CONFIDENCE_THRESHOLD` and the type `ReviewItemView`. `EvidenceStore` gains `recordValue(workspaceId, input, options?: { threshold?: number; actor?: Actor }): Promise<{ outcome: "written" | "queued"; duplicate: boolean }>` and `listReviewItems(workspaceId, { limit?, cursor? }): Promise<{ items: ReviewItemView[]; nextCursor: string | null }>`. `ReviewItemView.confidence` is a `number`; `createdAt` is an ISO string. The actor type is the one #64 already uses. No `packages/shared` type, no device or extension contract.
- No model is called here; evidence comes from the AI router result via the caller (ADR-0007).

## Failure modes

- Invalid input (blank evidence, `confidence` not a finite number in `[0,1]`, threshold outside `[0.75, 1]`, non-uuid `record_id` or `workspaceId`, `record_table` outside `RECORD_TABLES`): rejected before any query; nothing queued, nothing written.
- Held-item delete or its audit insert fails during a record delete: the record delete rolls back; the record, its ledger rows and its held rows all stay (as #96's EVD-65).
- Database failure on either path: the transaction rolls back and the call rejects; a failed queue insert must never fall through to a ledger write (fail closed: an uncertain value stays unwritten).
- Cross-workspace insert: refused by the RLS `with check` (42501).
- Update or delete by `mycrm_app`: refused (42501).
- Malformed cursor: rejected before any query.

## Alternatives

- A `status = 'held'` column on `field_values`: one table, but the ledger is "values that were accepted" and the winning-value view would have to filter held rows; a mistake exposes an unsure guess as a fact. A separate table makes "never written" structural.
- A threshold check only in capture: every writer would re-implement it; one `recordValue` keeps ADR-0004 in one place.
- Extending the delete in #99 instead: that PR is reviewed and may merge first; carrying the table here keeps the rule "the change that adds a quote-holding table adds its delete".
- Storing the threshold per workspace now: needs a settings table or a column owned by `workspaces`; deferred (Out of scope).

## ADR impact

- Follows ADR-0001 (RLS), ADR-0004 (below-threshold values go to the decision inbox, not the record; the queue is the inbox's source, the inbox itself is US-0702; held evidence goes with its record), ADR-0007 and ADR-0010.
- No new ADR: `review_items` stores the same kind of tenant data as `field_values`; `source_id` is a provider message id, so the keyed-HMAC rule does not apply.
