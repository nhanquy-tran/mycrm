# Design

## Decisions

- Handler contract change (from #169): a handler may return `{ inverse }` (jsonb, data only, never read as instructions or logged). The decide step stores it on the same row before `done`. `registerUndo(actionClass, fn)`: `fn(client, proposal)` runs on the same client; registering twice throws at start-up. The inverse payload names the field and the value the action wrote (`expect`); the undo function compares the current value and throws `UndoConflict` when it differs. A person's later edit or a later AI change wins (ADR-0004), so the undo never overwrites it.
- `recordDone(client, input)`: for `do_and_tell` runs. Called by the capability after it did the action on the same client, so action and record commit together. Inserts `status = 'done'`, evidence reference (`source_type`, `source_id`, non-blank), `summary`, `inverse`, `decided_by` null (null means the AI decided). Idempotent by `dedupe_key` (`on conflict do nothing`, returns the existing row). Only `pending` or `done` may be inserted (insert trigger).
- `undoProposal`, in the workspace transaction with the person actor: `update proposals set status = 'undone', undone_by, undone_at where id = $1 and status = 'done' and inverse is not null returning *`. No row: 404 (absent, another workspace; a non-uuid `:id` is 404 before any query), else 409 `not_undoable` (not done, or no inverse). Then `admit` for the person and the class: only `refuse` blocks (403 `admission_refused`; reason `unavailable` is 503). Then the registered undo function. No undo function: 409 `no_undo`. `UndoConflict`: 409 `changed_since`. Any other throw: 503 `undo_failed`. Every non-200 rolls back, so the row stays `done`. Two undoes at once: the guarded update lets one win, the other gets 409 `not_undoable`, and the undo runs once.
- Who decided: `decided_by`/`decided_at` (approver; null for AI) and `undone_by`/`undone_at` come from the session. The audit trigger records the undo with actor kind `person` and the undoer's id (ADR-0010).
- Roles: member and admin undo; viewer 403; no session 401; database failure 503 `unavailable`.
- `ProposalView` adds `undoable` (status `done`, inverse present, undo registered), `undone_by`, `undone_at`; the inverse is never returned.
- The builder edits the proposals store, registry and routes that #169 created under `apps/api/src/capabilities/decisions/`; file names are fixed there.
- Docs to update: none.

## Wiring

Forms: None. API only.
Navigation: None.

## Access

- Read: members and admins via `GET /proposals`; RLS select on `app.workspace_id`.
- Write: only `decisions`, as the app role in the workspace transaction; the column grant extends to `inverse`, `undone_by`, `undone_at`.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`.
- Volume: unchanged keyset pages of at most 100; no new list.
- Access columns: `status`, `decided_by`, `undone_by`, `undone_at`; set from the session, never by a body; the transition trigger fixes them once set.

## Data model

- Migration `NNNN_proposal_undo.sql` (next free number at build time): add `inverse jsonb`, `undone_by uuid references users on delete set null`, `undone_at timestamptz` to `proposals` (owner `decisions`; tenant column, RLS, FORCE and audit trigger exist from #169; no new table). Replace the transition trigger: add `done -> undone`, requiring `undone_by` and `undone_at`; an `undone` row is fixed (only `undone_by` may become null on user delete); `inverse` cannot change once the row is `done`. Replace the update grant with `status, decided_by, decided_at, inverse, undone_by, undone_at`. An insert trigger allows only `pending` or `done`. Existing rows: `inverse` null, so not undoable.
- Retention: with the workspace (cascade). `inverse` may hold personal data: never logged, never in errors, never returned.

## Contracts

- `packages/shared`: `ProposalView` extended additively; no installed client breaks.
- Errors: 401; 403 viewer or `admission_refused`; 404; 409 `not_undoable`, `no_undo`, `changed_since`; 503 `unavailable` or `undo_failed`.

## Failure modes

- Database or audit failure: 503, rolled back, row stays `done`.
- Undo function throws: rolled back, nothing it wrote persists. Outward effects are outbox rows on the client (#169 rule), so none escapes.
- Conflict: 409, nothing changed (fail closed; the person's edit stays).

## Alternatives

- Compute the inverse at undo time from history: rejected; the handler knows what it wrote, and the issue stores the inverse with the proposal.
- Overwrite regardless of later edits: rejected; a person's edit wins.

## ADR impact

Follows ADR-0004, ADR-0005 and ADR-0010. No new or changed ADR.
