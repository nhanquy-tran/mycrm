# Design: deals, pipeline stages, tasks and notes

## Decisions a builder could get wrong

- **The contacts key comes first.** #57's `contacts` table has no unique key on `(id, workspace_id)`, which the composite contact FKs need, so `NNNN_deals.sql` starts with `alter table contacts add constraint contacts_id_workspace_key unique (id, workspace_id);`. Do not edit #57's migration (`0012_records.sql` once merged); `id` is the primary key, so existing rows already satisfy the key.
- **Every record link is a database rule.** `deals.stage_id`, `deals.company_id` and `deals.contact_id`, and each task/note link, use one composite foreign key to the same workspace's row (for example `(company_id, workspace_id) references companies(id, workspace_id)`). A record can only point at a row in its own workspace; a code-level select-then-insert check is not enough. Tasks and notes carry `check (num_nonnulls(deal_id, contact_id, company_id) = 1)` so every task and note has exactly one link, and their links use `on delete cascade`.
- **`workspace_id` never comes from a request body** (as in #57): writes take it from the session context, `id` is generated in SQL, and each of the four tables enables and forces RLS with one policy per command for `mycrm_app` and attaches `audit_row_change('id', 'workspace_id')`.
- **Validation is inline and strict, through one shared helper in `records/`.** Required strings (a stage or deal `name`, a task `title`, a note `body`) must be non-empty and are trimmed; `position` is an integer; `amount` is null or a non-negative decimal string with at most 12 integer and 2 fraction digits (`^\d{1,12}(\.\d{1,2})?$`, matching `numeric(14,2)`); the task due and completed times (`due_at`, `completed_at`) are null or an ISO 8601 date-time with a zone offset (`Z` or `±hh:mm`) that `Date.parse` accepts; link ids are uuids or null. Anything else answers 400 before any query, so Postgres never raises 22P02 or 22003 and bad input never becomes a 503. On PATCH an absent field is left unchanged and `null` clears an optional field.
- **One link rule for task and note writes (REC-23, REC-24).** On create, exactly one of `dealId`, `contactId`, `companyId` is a non-null uuid. On PATCH, if the body has none of the three keys the links are unchanged; if it has any of them, exactly one must be a non-null uuid and the same `UPDATE` sets that column and sets the other two to null (this moves the link). Anything else (zero non-null, two non-null, or only nulls) answers 400 `{"error":"invalid_link"}` before any query. The `num_nonnulls` check stays as a database backstop only.
- **Shared list and validation helpers.** One keyset helper (encode/decode a cursor of ordered values, parse `limit`) and the validation helper live in one file under `records/` and are used by all four resources, so the two cursor shapes do not become four codecs.
- **Errors map by SQLSTATE.** 23503 (a link names a missing or foreign row) answers 400 `{"error":"link_not_found"}`; 23505 (a duplicate stage name) answers 409 `{"error":"conflict"}`; 23514 (the link check backstop, or the amount check, if validation ever misses) answers 400. Any other database error answers 503 `{"error":"unavailable"}`.
- **Lists use a value keyset, as in #57.** Deals, tasks and notes order by `(created_at, id) desc` with cursor base64url of `<created_at text>|<id>`. Stages order by `(position, name, id)` ascending (pipeline order, REC-29) with cursor base64url of `<position>|<name>|<id>` and `where (position, name, id) > ($1, $2, $3)` (split on the first and last `|`, since a name may contain one). `limit` 1..100 default 50; a malformed cursor or out-of-range `limit` answers 400 before any query. `pg` returns `numeric` as a string, so `amount` stays a string in the view.

## Data model

`packages/db/migrations/NNNN_deals.sql` (`NNNN` = the next free number on main; the tenant column is `workspace_id`, the app role is `mycrm_app`):

```sql
-- #57's contacts table gains the key the composite contact FKs reference.
alter table contacts add constraint contacts_id_workspace_key unique (id, workspace_id);

-- owner: records
create table pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pipeline_stages_id_workspace_key unique (id, workspace_id)
);
create unique index pipeline_stages_workspace_name_key on pipeline_stages (workspace_id, lower(name));

-- owner: records
create table deals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  stage_id uuid,
  company_id uuid,
  contact_id uuid,
  amount numeric(14,2) check (amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint deals_id_workspace_key unique (id, workspace_id),
  constraint deals_stage_workspace_fk foreign key (stage_id, workspace_id)
    references pipeline_stages(id, workspace_id) on delete set null (stage_id),
  constraint deals_company_workspace_fk foreign key (company_id, workspace_id)
    references companies(id, workspace_id) on delete set null (company_id),
  constraint deals_contact_workspace_fk foreign key (contact_id, workspace_id)
    references contacts(id, workspace_id) on delete set null (contact_id)
);

-- owner: records
create table tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  deal_id uuid,
  contact_id uuid,
  company_id uuid,
  due_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tasks_id_workspace_key unique (id, workspace_id),
  constraint tasks_exactly_one_link check (num_nonnulls(deal_id, contact_id, company_id) = 1),
  constraint tasks_deal_workspace_fk foreign key (deal_id, workspace_id)
    references deals(id, workspace_id) on delete cascade,
  constraint tasks_contact_workspace_fk foreign key (contact_id, workspace_id)
    references contacts(id, workspace_id) on delete cascade,
  constraint tasks_company_workspace_fk foreign key (company_id, workspace_id)
    references companies(id, workspace_id) on delete cascade
);

-- owner: records
create table notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  body text not null check (length(btrim(body)) > 0),
  deal_id uuid,
  contact_id uuid,
  company_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notes_id_workspace_key unique (id, workspace_id),
  constraint notes_exactly_one_link check (num_nonnulls(deal_id, contact_id, company_id) = 1),
  constraint notes_deal_workspace_fk foreign key (deal_id, workspace_id)
    references deals(id, workspace_id) on delete cascade,
  constraint notes_contact_workspace_fk foreign key (contact_id, workspace_id)
    references contacts(id, workspace_id) on delete cascade,
  constraint notes_company_workspace_fk foreign key (company_id, workspace_id)
    references companies(id, workspace_id) on delete cascade
);
```

- Each table enables and forces RLS with one policy per command for `mycrm_app`, `using`/`with check` on `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`, and `grant select, insert, update, delete on ... to mycrm_app`. Each attaches `audit_row_change('id', 'workspace_id')` (#10); #10's coverage test fails the build without it.
- `updated_at` is set to `now()` by the PATCH statement; no trigger.
- Retention: rows live with the workspace (`on delete cascade` on `workspaces`). A deal, contact or company delete cascades to its tasks and notes (REC-26); a contact or company delete sets `deals.contact_id` or `deals.company_id` to null and keeps the deal; a stage delete sets `deals.stage_id` to null and keeps the deal. The append-only audit log keeps every delete event, so the cascade is not silent. Existing rows: none in the four new tables; `contacts` rows already satisfy the new key because `id` is its primary key.

## Access

- Read: any workspace member through the GET routes; the RLS select policy limits rows to `app.workspace_id`.
- Write: members through the POST/PATCH/DELETE routes (viewers refused by WSP-50); RLS policies and the composite FKs keep writes inside the caller's workspace.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy; list routes add only the keyset cursor.
- Volume: a workspace can hold more than 1000 rows of any of the four; every list is limited to 100 rows on the `(created_at, id)` order, with no aggregate and no `offset`.
- Access columns: `workspace_id` (from the request context, never from the body and not changeable); `id` generated in SQL; the record link ids are set by the caller but validated to the same workspace by the composite FKs.

## Contracts

- `packages/shared/src/records.ts` gains `PipelineStageView`, `DealView`, `TaskView` and `NoteView` (camelCase fields, no `workspace_id`), re-exported through the existing index line from #57.
- HTTP (browser paths; the proxy strips `/api`): `GET/POST /records/pipeline-stages`, `GET/POST /records/deals`, `GET/POST /records/tasks`, `GET/POST /records/notes`, each with `GET/PATCH/DELETE .../:id`. Lists answer `{ stages, next }`, `{ deals, next }`, `{ tasks, next }`, `{ notes, next }`; create 201; update 200; delete 204; a missing or foreign id 404.
- No device or extension contract; the worker does not write these tables in this change.

## Failure modes

- Foreign-key violation (SQLSTATE 23503) because a link names a missing or foreign row: 400 `{"error":"link_not_found"}`, no row and no audit event.
- Unique violation (SQLSTATE 23505) creating or renaming a stage onto an existing name: 409 `{"error":"conflict"}`, the row is unchanged.
- Check violation (SQLSTATE 23514) from zero or two task/note links or a negative amount: validation answers 400 before the store; if the database backstop fires anyway it also answers 400, no row and no audit event.
- Any other database error: 503 `{"error":"unavailable"}`; each request is one transaction, so nothing is left half-written.
- Invalid body: 400 before any query; no row and no audit event.
- Deleting a record cascades its tasks and notes (and, for a contact or company, sets the deal links to null) in the same transaction; a failure rolls the whole delete back. The cascaded deletes and updates and their audit inserts run as the table owner, as in #57's REC-05, so they work only while the owner bypasses RLS (hosting gate #30); both REC-26 tests (deal delete; contact and company delete) assert those audit events so a hosting change that breaks this fails the build.
- Adding `contacts_id_workspace_key` fails only if `contacts` is missing (#57 not merged); the migration then fails and nothing is applied, which is why `Depends on: #57`.
- Missing audit actor (a bug): the insert fails and the whole request rolls back (ADR-0010).

## Alternatives

- Polymorphic `record_id`/`record_type` links for tasks and notes: fewer columns, but no foreign key, so nothing stops a link crossing workspaces; the three composite FKs make it a database invariant.
- `on delete restrict` for task/note links: keeps the data, but then a record cannot be deleted until its tasks and notes are removed first; cascade plus the audit log keeps deletion one step and not silent.
- A unique `position` for stages: rejected; renumbering stages on every insert is churn with no correctness benefit, and `order by position, name` is enough.

## ADR impact

- The migration has no destructive SQL: it creates four tables and adds one unique constraint to `contacts` (a brief lock, no data change), so it does not need `migration-approved`.

- Follows ADR-0010 (every write audited with its actor) and the WSP tenancy rules (forced RLS, `app.workspace_id`).
- New stored data: stage, deal, task and note rows (names, titles, bodies, an optional deal amount). No token or secret is stored, so the keyed-HMAC rule does not apply; the content stays cleartext because it is displayed and searched. Retention is the workspace's lifetime; no new ADR is proposed (a data-classification or retention ADR is a product decision, named in the PR body, not edited in this spec PR).
