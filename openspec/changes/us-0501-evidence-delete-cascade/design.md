# Design: record delete removes evidence

## Decisions a builder could get wrong

- **A database trigger, not a store call.** The delete happens in an `after delete ... for each row` trigger on `contacts` and `companies`, so it is atomic with the record delete and cannot be skipped by a route that forgets it. No cross-capability import is added (records never calls evidence). The function is owned by `evidence`; it is the only thing that deletes from `field_values`.
- **`security definer`, `set search_path = ''`, fully qualified names** (`public.field_values`). It deletes where `workspace_id = old.workspace_id and record_table = tg_table_name and record_id = old.id`: every value comes from the deleted row, never from caller input or the session setting. `revoke all on function ... from public`; `mycrm_app` gets no `execute` (a trigger needs none).
- **RLS and the owner.** `field_values` has forced RLS and no delete policy, so the function works only while its owner bypasses RLS (same limit as `accept_invitation`, `docs/platform-notes.md`, hosting gate #30). Add a platform-notes line if that changes.
- **Audit comes from the existing trigger.** `field_values`'s `audit_row_change` trigger must fire on delete (`after insert or update or delete`, as in migration 0007). The record delete sets the actor (`person`) via `withWorkspace`, and the trigger reads it inside the definer function. Audit rows hold ids and column names, never the quote (ADR-0010).
- **Fail closed.** If the evidence delete or its audit insert fails, the record delete rolls back: the record and its quotes both stay.
- **Company delete.** `contacts.company_id` is set to null by the records foreign key; contacts are not deleted, so contact evidence stays. Only the deleted record's own rows go.
- **Workspace delete.** The cascade from `workspaces` deletes contacts and companies, which fires the trigger; it must not block workspace deletion (no actor set and not `mycrm_app`, so the audit trigger records `system`).
- **Deals later.** The migration that creates `deals` must attach `evidence_delete_for_record` to it; its spec must say so. `RECORD_TABLES` and the trigger list stay in step.

## Data model

None new. Adds a function and two triggers; no table, column, policy or grant on a table changes. Retention: a record's evidence rows live exactly as long as the record. Existing rows: none. `mycrm_app` keeps select and insert only on `field_values` (EVD-06 unchanged).

## Access

- Read: unchanged (workspace members via RLS select on `field_values`).
- Write: a delete is reachable only by deleting a record the caller may delete (members, WSP-50; RLS on the records tables); the function filters on the deleted row's own workspace.
- Filter: `workspace_id = old.workspace_id`, `record_table = tg_table_name`, `record_id = old.id`.
- Volume: a record holds a handful of values per field; the delete is one SQL statement on the `(workspace_id, record_table, record_id, ...)` index prefix.
- Access columns: `workspace_id`, `record_table`, `record_id` are set at insert and never updated (no update grant).

## Contracts

None. No shared type, route or store change.

## Failure modes

- Evidence delete or audit insert fails: the whole record delete rolls back (EVD-65).
- Another workspace's rows with the same `record_id`: untouched, the filter includes `workspace_id` (EVD-64).
- Altered search path: `search_path = ''` and qualified names stop shadowing.

## Alternatives

- The records `DELETE` route calls the evidence store afterwards: needs a delete grant on an append-only table, a cross-capability call, and can leave quotes behind if the second call fails.
- `on delete cascade` foreign key from `field_values`: the target is polymorphic across tables (no FK, #64), and a cascade gives no named audited path.
- Leave it to the later GDPR tooling item: rejected by the architect; quotes from mail would persist after a member deletes the record.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0004 (evidence belongs to a value; when the record goes, so does its evidence) and ADR-0010 (deletes are audited, log stays append-only). No new ADR.
