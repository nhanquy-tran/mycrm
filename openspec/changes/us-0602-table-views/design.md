# Design: table views with filters and saved views

Builds on #57 (contacts, companies), #58 (deals, `pipeline_stages`) and #59 (page patterns).

## Decisions a builder could get wrong

- **One filter parser serves the query and the saved view** (`parseTableFilters(entity, input)` in `views.ts`). Whitelist: contacts `q`, `companyId`; companies `q`; deals `q`, `stageId`, `companyId`. An unknown key, a key not allowed for that entity, a non-uuid id, or a `q` that is not a string of 1..100 trimmed characters answers 400 `invalid_request` before any query. Saving a view runs the same parser, so a stored view is always valid.
- **`q` is a case-insensitive contains match with `%`, `_` and `\` escaped** (`ilike ... escape '\'`), over contacts `first_name`, `last_name`, `email`; companies `name`, `domain`; deals `name`. Values are bound parameters; column names come from a fixed map, never from input.
- **A stale filter is not an error.** A `companyId` or `stageId` naming a row since deleted returns 200 with no rows. Ids inside `filters` have no foreign key (jsonb).
- **Privacy of a view is enforced in the database**: the `saved_views` policies require `workspace_id = app.workspace_id` and `user_id = nullif(current_setting('app.actor_id', true), '')::uuid`. `user_id` is set from the session actor on insert, never from the body; PATCH accepts only `name` and `filters` (`entity` is fixed at creation).
- **Every `/records/views` handler sets the actor, reads included.** `GET /records/views` and the lookups inside `PATCH` and `DELETE` run `withWorkspace(pool, workspaceId, fn, { kind: "person", id: session.userId })`, because the select policy reads `app.actor_id`; the records `run(c, write, fn)` helper sets the actor only when `write` is true (`apps/api/src/capabilities/records/routes.ts`), so views handlers use their own helper that always passes the actor instead of calling `run(c, true, ...)` for reads. Without an actor the select policy matches no row (fail closed). The table query `GET /records/table/:entity` stays actor-less (workspace policies only).
- **Table query is read only and uses the #57 keyset** (`(created_at, id) desc`, cursor base64url of `<created_at text>|<id>`, `limit` 1..100 default 50). Response `{ rows, next }`; rows have the contact, company or deal view shape from #57 and #58.
- **HTTP answers.** Malformed body, filter or limit: 400 `invalid_request` before any query; a malformed cursor: 400 `invalid_cursor`, the code the reused #57 `parsePage` helper already answers (not remapped). Unknown `:entity`, non-uuid view `:id` (rejected before any query), missing view, another member's or workspace's view: 404. Duplicate name for the same member and entity (trimmed, case-insensitive): 409 `conflict` from the unique index (23505). Viewers: `GET` allowed; view `POST`, `PATCH`, `DELETE` 403 (default role rules, unchanged). No session 401. Any other database failure 503 `unavailable`; each request is one transaction.
- **Writes are guarded.** Update and delete are `where id = $1` under RLS, so a retry changes nothing and answers 404. Name is trimmed before the unique check.
- **View list is keyset paged** on `(created_at, id) desc`, limit 100, malformed cursor 400 `invalid_cursor` (same `parsePage` helper).
- **Page:** filters go out as query params; a 400 shows the API message and keeps inputs. Viewers can filter and apply but the save and delete controls are hidden (the API is the gate). The deal stage select loads stage names from the #58 `GET /records/pipeline-stages` route through `createViewsApi`; a failure there shows an alert and leaves the stage select empty. Styling reuses `.page`, `.table`, `.button`, `.alert`, `.muted` and `.filters` (all in `apps/web/src/styles.css`); no new CSS.

## Data model

`packages/db/migrations/NNNN_saved_views.sql` (`NNNN` = next free number on main; tenant column `workspace_id`; app role `mycrm_app`):

```sql
-- owner: records
create table saved_views (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  entity text not null check (entity in ('contacts', 'companies', 'deals')),
  name text not null check (length(btrim(name)) between 1 and 80),
  filters jsonb not null default '{}' check (jsonb_typeof(filters) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index saved_views_user_entity_name_key
  on saved_views (workspace_id, user_id, entity, lower(btrim(name)));
```

- ENABLE and FORCE RLS; select, insert, update and delete policies for `mycrm_app` with the two-part condition above (`with check` too); `grant select, insert, update, delete on saved_views to mycrm_app`; `audit_row_change('id', 'workspace_id')` trigger (ADR-0010); an isolation-harness fixture.
- Retention: a view lives until its member deletes it, the member's user row is deleted, or the workspace is deleted (cascade). Deleting a view loses only saved filters; nothing is derived from them. Existing rows: none; no destructive SQL.
- Holds no secret and no mail text: search text a member typed and record ids, stored cleartext.

## Access

- Read: the caller's own views only (RLS on actor); table rows by the #57/#58 workspace policies.
- Write: members and admins, own views only; viewers refused.
- Filter: `workspace_id` and `user_id = app.actor_id` in every `saved_views` policy.
- Volume: table reads and view lists are capped at 100 rows per page by keyset, no offset, no aggregate.
- Access columns: `workspace_id` and `user_id` (set by the API from the session, never from the body, not editable).

## Contracts

- `packages/shared/src/records.ts` gains `SavedViewView` `{ id, entity, name, filters, createdAt, updatedAt }`, re-exported through the existing index line.
- HTTP (browser paths, the proxy strips `/api`): `GET /records/table/:entity` -> `{ rows, next }`; `GET /records/views` -> `{ views, next }`; `POST /records/views` 201; `PATCH` 200; `DELETE` 204. No device or extension contract.

## Failure modes

- Invalid filter, body or limit: 400 `invalid_request`; invalid cursor: 400 `invalid_cursor`; both before any query. Unknown entity or view: 404.
- Duplicate view name: 409, nothing changed. Database failure on read or write: 503, nothing written, no audit event; the page shows an alert and keeps the rows already shown.
- No session 401; a failing role check refuses (fail closed). Unset workspace: RLS returns zero rows.
- A missing audit actor fails the insert and the request rolls back (ADR-0010).

## Alternatives

- Add filter params to the #57 and #58 list routes: fewer routes, but it edits routes owned by two open changes and would clash; a separate read route avoids that.
- Store views in the browser: no table, but views would not follow the member across devices and could not be audited.
- Free-form field filters: more power, but needs a safe query builder; a fixed whitelist is enough for this story.

## ADR impact

- Follows ADR-0010 (audited writes) and the workspace tenancy rules. New stored data is small and member-owned; no new ADR (retention is the member's or workspace's lifetime, named in the PR body).

## Wiring

- Forms: the filter form on `ViewsPage` calls the `createViewsApi` table query; success shows the rows, failure the API message. "Save view" calls the create call (success: the view appears in the saved list; 400 or 409: the message, inputs kept). "Apply" on a saved view sets the entity and filters and queries; "Delete" calls the delete call and removes it, a failure shows an alert.
- Navigation: The root component mounts `ViewsPage` at `/views` inside the shell; the header gets a "Views" link for every signed-in role.
