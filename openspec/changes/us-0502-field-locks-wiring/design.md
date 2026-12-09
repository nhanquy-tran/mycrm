# Design: wire field locks into records

## Decisions a builder could get wrong

- **Same transaction, row lock as the serialiser.** The PATCH runs the column `update` (which locks the row) and then the person-edit transaction form on the same client. `applyAiValue` starts with `select id from <table> where id = $1 for update` under `withWorkspace`, then the evidence-insert and winner transaction forms, and the column update only if the winner is the AI value it just inserted. An AI write and a person's edit therefore cannot interleave and the person's value is last. No count-then-write in code.
- **The column holds the winner.** Reads of records stay as they are. A person's PATCH writes the column and the edit; an AI write that loses changes nothing but the ledger.
- **Edited fields are the body's fields.** Only fields present in the body are recorded, under the view name (`first_name` is recorded as `firstName`; the existing `keys` aliases map to it). Stored value is the trimmed string; `null` clears (a lock on empty). Unknown body keys stay ignored as today.
- **Allow-list** `RECORD_FIELDS` (view names): contacts `firstName, lastName, email, phone, title, companyId`; companies `name, domain`; deals `name, stageId, companyId, contactId, amount`. Records maps view name to column (`firstName` to `first_name`); evidence does not know columns.
- **`applyAiValue(pool, workspaceId, input)`** takes an `EvidenceInput`; actor is `system`. Result `{ applied: boolean; reason?: 'locked' }`. The AI value is validated like a PATCH value for its column (uuid for `companyId`, `stageId`, `contactId`; numeric for `amount`; non-empty for required `firstName` and `name`) before the evidence insert; invalid means reject and write nothing, not even evidence.
- **Statuses (PATCH).** Unchanged: 400 invalid body, 404 not found or non-uuid id or another workspace, 403 viewer, 409 clash, 503 any database failure. A person-edit insert failure rolls back the column update and answers 503; a 404 or 400 writes no edit.
- **Boundaries.** Use `withWorkspace` from `../workspaces`; records imports evidence only through its `index.ts`; only evidence writes `field_values` and `person_edits`, only records writes record columns.

## Data model

None. No table, column, policy or migration. `person_edits` and `field_values` come from #65 and #64. Existing rows: none affected.

## Access

- Read: unchanged (RLS on workspace).
- Write: PATCH as the member's person actor; `applyAiValue` as `system`; RLS insert policies keep rows in the workspace.
- Filter: every query runs in `withWorkspace`; the winner read filters by table, id and field.
- Volume: one row per call; no list reads.
- Access columns: `workspace_id` comes from the session, never the body; `edited_by` comes from the session user.

## Contracts

- `packages/shared` unchanged. Evidence `index.ts` adds `RECORD_FIELDS` and the three transaction forms; records `index.ts` adds `applyAiValue`. #76 must call `applyAiValue`, never the store plus a column write.

## Failure modes

- Unknown field: rejected before any query, with an error naming the field and table.
- Database failure in the PATCH edit insert, the lock, the winner read or the column update: transaction rolls back, nothing changes, 503 (PATCH) or rejection (`applyAiValue`). A failed winner read never falls back to writing the AI value.
- Record missing or in another workspace: 404 on PATCH; `applyAiValue` rejects with not found and appends no evidence.

## Alternatives

- Compute the winner on every record read instead of keeping it in the column: touches every read and list; rejected as larger.
- Let #76 call `insertValue` and check the lock itself: that is the gap this change closes.

## ADR impact

- Follows ADR-0004 (person's edit wins), ADR-0001 (RLS), ADR-0005 (AI writes use one path, `applyAiValue`; admission wiring belongs to its callers). No new or changed ADR.
