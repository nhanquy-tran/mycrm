# Design

## Decisions

- `proposals(id, workspace_id, action_class, payload jsonb, summary text, source_type, source_id, evidence_quote text, dedupe_key, status, created_at, decided_by, decided_at, reject_reason text)`. Status check: `pending`, `approved`, `rejected`, `done`, `undone`. Action class check: the 8 ADR-0005 classes. `decided_by uuid references users on delete set null`, as #166 does for `updated_by`, so deleting an account neither blocks nor erases the decision.
- Evidence (ADR-0004): `source_type` (`message`, `event`, `transcript`, `note`, `instruction`), `source_id` and `evidence_quote` are NOT NULL and non-blank, the same rule as `field_values` (`quote text not null check (length(btrim(quote)) > 0)`); a proposal without evidence cannot be stored. `createProposal` requires the quote and copies it, trimmed, from the caller's evidence. For `instruction` (a request a person typed, #186) a check also requires `source_id` to be a uuid (the caller generates one per request) and `char_length(evidence_quote) <= 500` (the typed sentence, trimmed); `createProposal` refuses a longer or blank sentence before the insert, and the check is the backstop. `evidence_quote` is mail or typed text: it is returned to members and admins in `ProposalView` and never appears in logs, errors or the egress log; the audit trigger records column names only. `summary` is trimmed and a blank one is rejected by a check. `payload` is data for the handler, never read as instructions, never logged, never returned by the API.
- `createProposal(client, input)` inserts `pending` on the caller's transaction; the caller got `propose` from `admit` first. Idempotent: optional `dedupe_key` with a unique index `(workspace_id, dedupe_key)` and `on conflict do nothing`, returning the existing row, so a retried sync cannot create two.
- Handlers: `registerHandler(actionClass, fn)` fills a module map; `fn(client, proposal)` returns a promise and runs on the same client. Registering a class twice throws at start-up. One handler serves each action class; when several items propose actions of the same class (for example `settings`), that class's handler dispatches on `payload.kind` and throws on an unknown kind (a handler failure, so the proposal stays pending). This is the whole registry interface that #170, #171, #172, #178, #179, #180, #186 and #187 build on; it does not change in those items.
- Handler contract (stated on `registerHandler`): a handler MUST write only through the passed client and MUST NOT call a provider, send mail or cause any other outward effect itself. An outward effect is recorded as a row on that client (an outbox or job row owned by the handler's capability) and performed after commit by that capability's worker, which is idempotent on the row. So a rollback after the handler leaves no effect behind, and a second approval can never send twice.
- Transaction: approve, reject and batch run in the standard workspace transaction from the workspaces capability (the with-workspace helper in `workspaces/context.ts`) with the session's workspace and the actor `{ kind: "person", id: session user }`. Without the actor the audit trigger raises `P0001` for `mycrm_app` and the decision would roll back as 503.
- Approve (one, and each id in a batch), inside that transaction: `select ... where id = $1 for update` (no row: 404, absent or another workspace; not `pending`: 409 `not_pending`), a savepoint (see Stale), then `update proposals set status = 'approved', decided_by, decided_at where id = $1 and status = 'pending' returning *`. Then `admit` (#166) on the same client with the person actor and the proposal's class. The person's click is the decision, so `run` and `propose` both allow the approval (a person's `external_send` is always `propose` under DEC-03 of #166, and it must still run). Only `refuse` blocks: reasons `role`, `not_a_member`, `unknown_class` and `workspace_mismatch` answer 403 `admission_refused`; reason `unavailable` answers 503 `unavailable`. Then the handler, then status `done`. Any throw rolls the unit back, so the proposal stays `pending` (fail closed). No registered handler: 409 `no_handler`, stays pending. A handler throw: 503 `handler_failed`.
- Stale (for #180): a handler may throw `StaleProposalError(code)`, exported from `decisions/index.ts`, when the world changed since the proposal was made (the stage already moved). `code` is a short kebab-case string (`^[a-z0-9]+(-[a-z0-9]+)*$`, at most 64 characters), never mail text; the constructor throws a `TypeError` for any other code, which approve treats as a handler failure (503 `handler_failed`, stays pending). On `StaleProposalError` approve rolls back to the savepoint taken after the row lock (the handler's writes and the `approved` status are undone; the lock is kept), then runs `update proposals set status = 'rejected', decided_by, decided_at, reject_reason = code where id = $1 and status = 'pending'` and answers 409 `{ error: "stale", reason: code }`. The transaction commits, so the rejection is recorded and audited. Manual reject leaves `reject_reason` null.
- Reject: the same guarded update to `rejected`; no handler and no `admit` run (the route role gate already limits deciding to members and admins).
- Batch: body `{ ids: uuid[] }`, 1 to 50 ids; duplicates are removed first. Empty, over 50, non-array or any non-uuid is 400 `invalid_request` and nothing runs. `decideBatch` runs each id in its own savepoint inside the one workspace transaction, so one failure does not undo the others. Answer 200 `{ results: [{ id, outcome }] }` in request order, outcome one of `done`, `rejected`, `stale`, `not_found`, `not_pending`, `refused`, `no_handler`, `failed` (a handler throw, or an `admit` refuse with `unavailable`).
- Roles: member and admin decide; a viewer gets 403; no session 401. `decided_by` and `decided_at` are set by the server from the session; the body cannot set them.
- List: `GET /proposals?status=&limit=&cursor=`; default limit 50, maximum 100, newest first, keyset on `(created_at, id)`; the cursor is base64url of `created_at::text|id`; a malformed cursor or unknown status is 400. decisions keeps its own small cursor code and does not import records internals.
- Docs to update: none.

## Lead decisions

- Approval treats `propose` from `admit` as allowed (the architect's fix): a person approving a proposal is the decision `propose` waits for. Without this every `external_send` would stay pending forever.
- Outward effects go through an outbox row written on the handler's client and run after commit. This binds #172 (send) and later provider handlers; each of those items owns its outbox table and worker. No queue is added here.
- The `undone` transition (`done -> undone`) is not allowed by this change's transition trigger; #171 (undo) adds it by modifying that trigger in its own migration.

## Lead decisions (amendment, 2026-12-09)

1. `proposals.evidence_quote` text NOT NULL with a non-blank check. `createProposal` requires it and copies it from the caller's evidence, the same rule as `field_values.quote`. `ProposalView` returns it. For #170 (the inbox page shows each proposal's summary and evidence quote).
2. A handler may throw `StaleProposalError(code)`, exported from `decisions/index.ts`; the code is a short kebab-case string, never mail text. Approve then records status `rejected` with `decided_by` set to the approver and `decided_at`, stores the code in the new nullable `reject_reason` column (set only on that path, with a check that it is a short code), and answers 409 `stale`. The transition trigger allows this (it is the existing `pending -> rejected` transition), and nothing else changes. For #180 (stage moves).
3. A fifth `source_type`, `instruction`, for a request a person typed. Its `source_id` is a uuid generated per request, and `evidence_quote` holds the typed sentence, trimmed and at most 500 characters. For #186 (field by description).
4. One handler serves each action class and dispatches on `payload.kind` when several items share a class (for example `settings`); an unknown kind is a handler failure.

## Wiring

Forms: None. API only; no page, form or handler is added.
Navigation: None.

## Access

- Read: members and admins through `GET /proposals`, limited by the RLS select policy on `app.workspace_id`; viewers are refused at the route.
- Write: only the `decisions` capability inserts and updates, as the app role inside the workspace transaction; the app role may update only `status`, `decided_by`, `decided_at` and `reject_reason` (column grant), and a trigger allows only the transitions in Data model; there is no delete policy (rows stay for the "who decided" record of US-0703).
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy and query.
- Volume: at most 100 rows per page by keyset; no unbounded read.
- Access columns: `workspace_id`, `status`, `decided_by` and `decided_at`; the session sets the workspace and the decider, no route lets a body change them (nor `reject_reason`, which only a handler's `StaleProposalError` sets), and the database keeps a decided row fixed.

## Data model

- Table `proposals` preceded by `-- owner: decisions`; tenant column `workspace_id references workspaces on delete cascade`; ENABLE and FORCE RLS; select, insert and update policies for `mycrm_app`; grants `select`, `insert` and `update (status, decided_by, decided_at, reject_reason)` only, so `payload`, `action_class`, `summary`, the evidence (`source_type`, `source_id`, `evidence_quote`), `dedupe_key`, `workspace_id` and `created_at` cannot be changed after a person saw the summary; the ADR-0010 trigger `audit_row_change('id', 'workspace_id')`; index `(workspace_id, status, created_at desc, id desc)`; an isolation-harness fixture in `packages/db/src/isolation.db.test.ts`.
- Checks: `source_type in ('message','event','transcript','note','instruction')`; `length(btrim(source_id)) > 0`; `length(btrim(evidence_quote)) > 0`; `source_type <> 'instruction' or (source_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and char_length(evidence_quote) <= 500)`; `reject_reason is null or (reject_reason ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(reject_reason) <= 64)`; `reject_reason is null or status = 'rejected'`. A violation raises 23514.
- Transition trigger (`before update`, same migration): when `status` changes, only `pending -> approved`, `pending -> rejected` and `approved -> done` are allowed, and a row leaving `pending` must have `decided_by` and `decided_at`; when `status` does not change on a row that is not `pending`, `decided_at` must not change and `decided_by` may change only to null (the user delete rule). `reject_reason` may become non-null only on the `pending -> rejected` change and never changes afterwards. Every other column must stay unchanged. A violation raises `check_violation` (SQLSTATE 23514). A rollback, not an update, returns a failed approval to `pending`.
- Migration `NNNN_proposals.sql` takes the next free number at build time, after #166's autonomy settings migration.
- Retention: kept as long as the workspace, removed by cascade with it. `payload` may hold personal data, so it never appears in logs, errors or the egress log. `evidence_quote` is mail or typed text and has the same rule. Existing rows: none (the table is not built yet).

## Contracts

- Shared types in `packages/shared`: `ProposalStatus` and `ProposalView` (id, action class, summary, evidence source type and id, evidence quote, status, created, decided by and at, reject reason or null; no payload). `StaleProposalError` (class with a readonly code) from `decisions/index.ts`.
- Errors: 401 no session; 403 viewer or `admission_refused`; 400 `invalid_request` or `invalid_cursor`; 404 absent, another workspace's, or a non-uuid `:id` (rejected before any query); 409 `not_pending`, `no_handler` or `stale` (body `{ error: "stale", reason: <code> }`, the proposal is then `rejected`); 503 `unavailable` (database failure, or `admit` refuse with `unavailable`) or `handler_failed`. No extension or device API is touched.
- Other capabilities use `createProposal` and `registerHandler` only through `decisions/index.ts`.

## Failure modes

- Database error: 503 and the unit is rolled back. An audit trigger failure rolls back too (ADR-0010), so no decision goes unrecorded.
- `admit` refuses with `unavailable`: 503 `unavailable`, the proposal stays `pending`.
- Handler failure or refused admission: the proposal stays `pending`. Because a handler writes only through the passed client and records outward effects as outbox rows, nothing it did persists and nothing left the system.
- A failure after the handler (the `done` update, the audit trigger or the commit): the whole unit rolls back, including the handler's outbox row, so no effect runs and a later approval runs the handler once.
- Two people approving at once: the row lock (`for update`) and the guarded update let one win; the other waits, then gets 409 `not_pending`, and the handler runs once.
- A stale proposal: the handler's writes roll back to the savepoint and the rejection with its code commits; a failure of that reject update or the commit rolls back the whole unit, so the proposal stays `pending` (503 `unavailable`).
- A failing unit in a batch leaves the other units as they were.

## Alternatives

- Run handlers after commit through a queue owned by decisions: rejected; the issue asks for the same transaction. The outbox rule gives the same at-most-once effect while keeping each handler's own writes atomic with the decision.
- Let handlers call providers directly inside the transaction: rejected; a rollback after the call would leave the effect done and the proposal pending, so a second approval would repeat it.
- Guard decided rows in route code only: rejected; any app-role update could reopen or rewrite a decided row, which breaks the ADR-0004 evidence rule and the US-0703 "who decided" record.
- Leave a stale proposal `pending` with 409 for a person to reject by hand: rejected; #180 needs it rejected with a reason, and the inbox would fill with proposals that can never run.
- Store the typed instruction in `summary` instead of a new source type: rejected; ADR-0004 wants a source and a quote, and `summary` is written by the proposer, not the person.
- One failing id aborts the whole batch: rejected; a person would lose up to 49 good decisions for one bad row.

## ADR impact

Follows ADR-0004 (evidence reference and quote required, and fixed once decided; a person's typed request is its own source, `instruction`), ADR-0005 (admission before the handler, so approval does not bypass roles; the person's approval is the decision `propose` waits for) and ADR-0010 (audit). No new or changed ADR.
