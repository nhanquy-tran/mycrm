# Design

## Decisions

- `proposals(id, workspace_id, action_class, payload jsonb, summary text, source_type, source_id, dedupe_key, status, created_at, decided_by, decided_at)`. Status check: `pending`, `approved`, `rejected`, `done`, `undone`. Action class check: the 8 ADR-0005 classes.
- Evidence (ADR-0004): `source_type` (`message`, `event`, `transcript`, `note`) and `source_id` are NOT NULL and non-blank, the same rule as `field_values`; a proposal without evidence cannot be stored. The proposal holds the reference only, never the quote. `summary` is trimmed and a blank one is rejected by a check. `payload` is data for the handler, never read as instructions, never logged, never returned by the API.
- `createProposal(client, input)` inserts `pending` on the caller's transaction; the caller got `propose` from `admit` first. Idempotent: optional `dedupe_key` with a unique index `(workspace_id, dedupe_key)` and `on conflict do nothing`, returning the existing row, so a retried sync cannot create two.
- Handlers: `registerHandler(actionClass, fn)` fills a module map; `fn(client, proposal)` runs on the same client. Registering a class twice throws at start-up.
- Approve (one, and each id in a batch), inside the workspace transaction: `update proposals set status = 'approved', decided_by, decided_at where id = $1 and status = 'pending' returning *`. No row: a select tells 404 (absent or another workspace) from 409 `not_pending`. Then `admit` with actor `person` and the proposal's class (a person who may not do that class, for example a member and `delete`, gets 403 `admission_refused` and nothing changes), then the handler, then status `done`. Any throw rolls the unit back, so the proposal stays `pending` (fail closed). No registered handler: 409 `no_handler`, stays pending. A handler throw: 503 `handler_failed`.
- Reject: the same guarded update to `rejected`; no handler runs.
- Batch: body `{ ids: uuid[] }`, 1 to 50 ids; duplicates are removed first. Empty, over 50, non-array or any non-uuid is 400 `invalid_request` and nothing runs. `decideBatch` runs each id in its own savepoint inside the one workspace transaction, so one failure does not undo the others. Answer 200 `{ results: [{ id, outcome }] }` in request order, outcome one of `done`, `rejected`, `not_found`, `not_pending`, `refused`, `no_handler`, `failed`.
- Roles: member and admin decide; a viewer gets 403; no session 401. `decided_by` and `decided_at` are set by the server from the session; the body cannot set them.
- List: `GET /proposals?status=&limit=&cursor=`; default limit 50, maximum 100, newest first, keyset on `(created_at, id)`; the cursor is base64url of `created_at::text|id`; a malformed cursor or unknown status is 400. decisions keeps its own small cursor code and does not import records internals.
- Docs to update: none.

## Wiring

Forms: None. API only; no page, form or handler is added.
Navigation: None.

## Access

- Read: members and admins through `GET /proposals`, limited by the RLS select policy on `app.workspace_id`; viewers are refused at the route.
- Write: only the `decisions` capability inserts and updates, as the app role inside the workspace transaction; there is no delete policy (rows stay for the "who decided" record of US-0703).
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy and query.
- Volume: at most 100 rows per page by keyset; no unbounded read.
- Access columns: `workspace_id`, `status`, `decided_by` and `decided_at`; the session sets the workspace and the decider, and no route lets a body change them.

## Data model

- Table `proposals` preceded by `-- owner: decisions`; tenant column `workspace_id references workspaces on delete cascade`; ENABLE and FORCE RLS; select, insert and update policies for `mycrm_app`, grants for the same three; the ADR-0010 trigger `audit_row_change('id', 'workspace_id')`; index `(workspace_id, status, created_at desc, id desc)`; an isolation-harness fixture in `packages/db/src/isolation.db.test.ts`. Migration `NNNN_proposals.sql` takes the next free number at build time.
- Retention: kept as long as the workspace, removed by cascade with it. `payload` may hold personal data, so it never appears in logs, errors or the egress log. Existing rows: none.

## Contracts

- Shared types in `packages/shared`: `ProposalStatus` and `ProposalView` (id, action class, summary, evidence reference, status, created, decided by and at; no payload).
- Errors: 401 no session; 403 viewer or `admission_refused`; 400 `invalid_request` or `invalid_cursor`; 404 absent, another workspace's, or a non-uuid `:id` (rejected before any query); 409 `not_pending` or `no_handler`; 503 `unavailable` or `handler_failed`. No extension or device API is touched.
- Other capabilities use `createProposal` and `registerHandler` only through `decisions/index.ts`.

## Failure modes

- Database error: 503 and the unit is rolled back. An audit trigger failure rolls back too (ADR-0010), so no decision goes unrecorded.
- Handler failure or refused admission: the proposal stays `pending` and nothing the handler did persists.
- Two people approving at once: the guarded update lets one win; the other gets 409 `not_pending` and the handler runs once.
- A failing unit in a batch leaves the other units as they were.

## Alternatives

- Run handlers after commit through a queue: rejected; the issue asks for the same transaction, and a retry could run an action twice.
- One failing id aborts the whole batch: rejected; a person would lose up to 49 good decisions for one bad row.

## ADR impact

Follows ADR-0004 (evidence reference required), ADR-0005 (admission before the handler, so approval does not bypass levels or roles) and ADR-0010 (audit). No new or changed ADR.
