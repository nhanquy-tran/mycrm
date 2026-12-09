# Design: wire field locks into records

## Decisions a builder could get wrong

- **Same transaction, row lock as the serialiser.** The PATCH runs the column `update` (which locks the row) and then the person-edit transaction form on the same client. `applyAiValue` starts with `select id from <table> where id = $1 for update`, then on the same client inserts the evidence, reads whether the field has a person edit, and updates the column unless it has one. An AI write and a person's edit therefore cannot interleave and the person's value is last. No read-then-write outside the row lock, and no count-then-write in code.
- **The lock is decided from `person_edits` only.** `locked` means a person edit exists for the field. `applyAiValue` uses only the `source` of `getWinningValue` (`person` or not) and never compares AI evidence rows. AI evidence `created_at` defaults to `now()`, the transaction start, so two AI rows can tie (two writes in one transaction) or arrive out of order (an earlier-started transaction takes the row lock last). Comparing them would make a later AI write lose to an earlier one with no person involved. Among AI values the column holds the last one applied under the row lock. `getWinningValue`'s AI ordering stays as #65 defines it and serves history, not this write. No migration.
- **The column holds the person's value, else the last applied AI value.** Reads of records stay as they are. A person's POST or PATCH writes the column and the edit; an AI write on a locked field changes nothing but the ledger.
- **A value a member typed is locked however it arrived (ADR-0004).** The lock is a `person_edits` row; nothing else locks a field. So both writes by a person record edits, in the same transaction as the row write:
  - PATCH: one edit per field present in the body, including `null` (a cleared field is a lock on empty).
  - POST: one edit per non-null field in the body. A field left out or sent as null on create was not typed, so it stays open for AI values.
  - Chosen over "a non-null column with no ledger row counts as locked": that rule also locks a row an AI caller has just inserted in its own transaction, so the caller's own evidence would come back `locked`.
- **Edited fields use the view name.** `first_name` is recorded as `firstName` (the existing `keys` aliases map to it). The stored value is the value the PATCH or POST validation produced, as a string: text fields and `amount` trimmed, link ids as given. Unknown body keys stay ignored as today.
- **Allow-list** `RECORD_FIELDS` (view names): contacts firstName, lastName, email, phone, title, companyId; companies name, domain; deals name, stageId, companyId, contactId, amount. Records maps each view name to its column; evidence does not know columns.
- **One validation helper, from #58.** `applyAiValue` validates the value with `readFields` from `records/helpers.ts`, the shared field validation #58 adds (build PR #123) that the POST and PATCH use. It is called with the table's field list and `partial` true: required text non-empty after trim, link ids uuid, `amount` matching `^\d{1,12}(\.\d{1,2})?$`. `applyAiValue` defines no rules of its own. An invalid value rejects before any query and writes nothing, not even evidence. This change is not built until #58 is merged: the deals table, its routes and that helper must exist.
- **One edit-recording helper.** POST and PATCH of all three tables record their edits through one helper in `records/`, not three copies.
- **`applyAiValue(pool, workspaceId, input, options)`** takes an `EvidenceInput`; actor is `system`. Result `{ applied: boolean; reason?: 'locked' }`. `options.admitted` must be `true` (see Admission). Without `options.client` it opens its own `withWorkspace` transaction. With `options.client` (a caller's client already inside `withWorkspace` for the same workspace) it runs on that client, opens no transaction and throws on any failure, so the caller's transaction rolls back.
- **Evidence transaction form.** Evidence exports `evidenceTx(client)`, which gives `insertValue`, `recordPersonEdit` and `getWinningValue` with the store's signatures and validation, running on the caller's client. Records uses it for every evidence call on the POST, PATCH and `applyAiValue` paths.
- **Statuses (POST and PATCH).** Unchanged: 400 invalid body, 404 not found or non-uuid id or another workspace (PATCH), 403 viewer, 409 clash, 503 any database failure. A person-edit insert failure rolls back the row write and answers 503; a 400, 403 or 404 writes no edit.
- **Admission (ADR-0005), fail closed.** The admission function arrives with US-0701 and does not exist yet. `applyAiValue` requires `options.admitted === true` and rejects before any query without it, writing nothing. A caller sets it only after admitting the action: #76's resolve run, and any later agent or capture job. US-0701 replaces the marker with the real admission call; #76 sets the marker and carries a task to switch when US-0701 lands.
- **Boundaries.** Use `withWorkspace` from `../workspaces`; records imports evidence only through its `index.ts`; only evidence writes `field_values` and `person_edits`, only records writes record columns.

## Data model

None. No table, column, policy or migration. `person_edits` and `field_values` come from #65 and #64. Existing rows: no backfill. No deployment exists yet (host deferred, `docs/architecture.md`), so no member-typed record predates POST and PATCH recording edits, and no AI value reaches a record column before this change (#76 builds after it).

## Access

- Read: unchanged (RLS on workspace).
- Write: POST and PATCH as the member's person actor; `applyAiValue` as `system`; RLS insert policies keep rows in the workspace.
- Filter: every query runs in `withWorkspace`; the winner read filters by table, id and field.
- Volume: one row per call; no list reads.
- Access columns: `workspace_id` comes from the session, never the body; `edited_by` comes from the session user.

## Contracts

- `packages/shared` unchanged.
- Evidence `index.ts` adds `RECORD_FIELDS` and `evidenceTx`; `RECORD_TABLES` gains `deals`.
- Records `index.ts` adds `applyAiValue`.
- AI writers: every AI value that reaches a record column, and its evidence, goes through `applyAiValue`, with `options.client` when the caller runs its own transaction. A caller never reads the winner itself, writes `field_values` itself or writes a record column itself. For a row the caller inserted earlier in the same transaction, `applyAiValue` records the evidence and writes the same value again.
- This replaces the evidence writer export and the resolver's own winner read in spec PR #117 (#76). #76's spec must change to call `applyAiValue` with its transaction client and drop that export, so both specs name the same exports.

## Failure modes

- Unknown field: rejected before any query, with an error naming the field and table.
- Database failure in the POST or PATCH edit insert, the row lock, the evidence insert, the winner read or the column update: the transaction rolls back, nothing changes, 503 (POST, PATCH) or rejection (`applyAiValue`; with a caller's client the caller's transaction rolls back). A failed winner read never falls back to writing the AI value.
- `options.admitted` missing or not `true`: rejected before any query, nothing written.
- Record missing or in another workspace: 404 on PATCH; `applyAiValue` rejects with not found and appends no evidence.
- A link id naming a missing row (23503) on the `applyAiValue` column write: rejects and rolls back the evidence insert.

## Alternatives

- Compute the winner on every record read instead of keeping it in the column: touches every read and list; rejected as larger.
- Let #76 call the evidence store and check the lock itself (spec PR #117 as drafted): a check-then-write outside the row lock, the gap this change closes.
- Treat a non-null column with no ledger row as locked instead of recording edits on POST: rejected above (locks rows a caller inserts in its own transaction).
- Default `field_values.created_at` to `clock_timestamp()` and keep comparing AI rows for the write: needs a migration and still gives no reason for one AI value to block another; rejected.

## ADR impact

- Follows ADR-0004 (person's edit wins), ADR-0001 (RLS), ADR-0005 (AI writes use one path, `applyAiValue`, which refuses a write its caller has not admitted). No new or changed ADR.
