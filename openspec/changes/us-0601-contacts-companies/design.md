# Design: contacts and companies

## Decisions a builder could get wrong

- **Same-tenant company link is a database rule.** `contacts.company_id` and `contacts.workspace_id` share one composite foreign key to `companies(id, workspace_id)`, using Postgres 17 `on delete set null (company_id)`. A contact can only point at a company in its own workspace, and deleting a company keeps the contact with a null link. Do not replace this with a code-level `select`-then-`insert` check: a race could link a contact to another workspace's row.
- **`workspace_id` never comes from a request body.** Every write takes it from the session context (`withWorkspace`); the insert sets it from the context and RLS `with check` plus the update policy stop a row moving to another workspace. `id` is `gen_random_uuid()`, generated in SQL, never client-supplied.
- **Validation is inline and strict.** Required fields (`companies.name`, `contacts.first_name`) must be non-empty strings; optional fields must be strings or null; `companyId` must be a uuid or null; anything else answers 400 before any query. Unknown extra fields are ignored. String fields are trimmed before they are stored, so `Acme ` and `Acme` are the same company name. A `:id` path param that is not a uuid answers 404, and a `companyId` query param that is not a uuid answers 400, both before any query (so Postgres never raises 22P02 and a typo never looks like an outage). On PATCH, an absent field is left unchanged, `null` clears an optional field (`companyId: null` unlinks the company), and `null` on a required field answers 400.
- **Pagination is a value keyset, newest first.** Lists order by `(created_at, id) desc` and page with `where (created_at, id) < ($1::timestamptz, $2::uuid)`; `limit` 1..100, default 50. The cursor `next` is base64url of `<created_at text>|<id>`, where SQL returns `created_at::text` for the last row; it carries the values, not a row lookup, so deleting that row between pages does not end the list early. Never round-trip `created_at` through a JS `Date` (microsecond precision would repeat or skip rows). A cursor that does not decode to a timestamp and a uuid answers 400 `{"error":"invalid_cursor"}`, and a `limit` outside 1..100 answers 400, both before any query.
- **Writes carry the actor.** Create, update and delete pass `{ kind: "person", id: session.userId }` to `withWorkspace` so the ADR-0010 trigger audits them; reads pass no actor and write no audit row.
- **Mount and roles.** `recordsRoutes(deps.workspaces.pool)` mounts inside the existing `if (deps.workspaces)` block in `apps/api/src/app.ts`; `main.ts` does not change. Roles come from the WSP-50 defaults (viewer reads, member writes), so no `requireRole`.

## Data model

`packages/db/migrations/NNNN_records.sql` (`NNNN` = the next free number on main; the tenant column is `workspace_id`, the app role is `mycrm_app`):

```sql
-- owner: records
create table companies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  domain text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint companies_id_workspace_key unique (id, workspace_id)
);
create unique index companies_workspace_name_key on companies (workspace_id, lower(name));

-- owner: records
create table contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  company_id uuid,
  first_name text not null check (length(btrim(first_name)) > 0),
  last_name text,
  email text,
  phone text,
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contacts_company_workspace_fk foreign key (company_id, workspace_id)
    references companies(id, workspace_id) on delete set null (company_id)
);
```

- Both tables `enable` and `force row level security`; one policy each for select, insert, update and delete, `using`/`with check` = `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; `grant select, insert, update, delete on ... to mycrm_app`.
- Both tables attach `audit_row_change('id', 'workspace_id')` (#10); #10's coverage test fails the build without it.
- `updated_at` is set to `now()` by the PATCH statement; no trigger.
- Retention: rows live with the workspace (`on delete cascade` on `workspaces`); per-record delete is a hard delete with the consequences in REC-05 (a company delete keeps its contacts). Deleting a contact deletes only that row: the append-only audit log keeps the delete event (its `row_id` is text, so history survives). Existing rows: none (new tables).

## Access

- Read: any workspace member through the GET routes; the RLS select policy limits rows to `app.workspace_id`.
- Write: members through the POST/PATCH/DELETE routes (viewers refused by WSP-50); RLS insert/update/delete policies and the composite FK keep writes inside the caller's workspace.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy; the list route adds an optional `companyId` filter and the keyset cursor.
- Volume: a workspace can hold more than 1000 contacts; every list is limited to 100 rows on the `(created_at, id)` order, with no aggregate and no `offset`.
- Access columns: `workspace_id` (from the request context, never from the body and not changeable); `id` generated in SQL.

## Contracts

- `packages/shared/src/records.ts` exports `ContactView` and `CompanyView` (camelCase, no `workspace_id`), re-exported from `packages/shared/src/index.ts`.
- HTTP (browser paths; the proxy strips `/api`): `GET /api/records/contacts`, `POST /api/records/contacts`, `GET/PATCH/DELETE /api/records/contacts/:id`, and the same five for `/api/records/companies`. Lists answer `{ contacts, next }` / `{ companies, next }`; create answers 201 with the row; update 200; delete 204; an id that is missing or in another workspace answers 404 (the row is not visible to the caller's query).
- No device or extension contract; the worker does not write records in this change.

## Failure modes

- Foreign-key violation (SQLSTATE 23503) on a contact create or patch, because `companyId` names a company that is missing or in another workspace: 400 `{"error":"company_not_found"}`, no row and no audit event.
- Unique violation (SQLSTATE 23505) on a company create or rename onto an existing name in the workspace: 409 `{"error":"conflict"}`, the row is unchanged.
- Any other database error: 503 `{"error":"unavailable"}`; each request is one transaction, so nothing is left half-written.
- Invalid body: 400 before any query; no row and no audit event.
- Company delete that cannot re-link contacts: the `on delete set null` runs in the same transaction, so a failure rolls back the delete.
- The `on delete set null` update runs as the table owner, so its contact audit insert runs as the owner against `audit_events` (forced RLS, policies only `to mycrm_app`). It works only while the owner bypasses RLS (`docs/platform-notes.md`, hosting gate #30); the REC-05 test asserts the contact's audit event so a hosting change that breaks this fails the build.
- Missing audit actor (a bug): the insert fails and the whole request rolls back (ADR-0010).

## Alternatives

- Single-column `company_id` FK plus a code-level "company is in this workspace" check: less SQL, but a race could link a contact to another workspace's company; the composite FK makes it a database invariant.
- A shared `packages/records` store so the worker can reuse the CRUD later: cleaner for F-03 capture, but nothing needs it yet; the capture issue can lift the store out when it has a consumer.
- One "party" table for both: fewer tables, but contacts and companies have different fields and links; separate tables keep the CRM model clear.

## ADR impact

- Follows ADR-0010 (every write audited with its actor) and the WSP tenancy rules (forced RLS, `app.workspace_id`).
- New stored data: contact and company rows (names, emails, phones — primary tenant data, not derived or logged). No token or secret is stored, so the keyed-HMAC rule for identifiers does not apply; names and emails stay cleartext because they are displayed and searched. Retention is the workspace's lifetime. No new ADR is proposed here: a data-classification or retention ADR is a product decision, named in the PR body, not edited in this spec PR.
