# Design: record delete removes evidence

## Decisions a builder could get wrong

- **A database trigger, not a store call.** The delete happens in an `after delete ... for each row` trigger on `contacts`, `companies`, `deals`, `tasks` and `notes`, so it is atomic with the record delete and cannot be skipped by a route that forgets it. No cross-capability import is added (records never calls evidence). The function is owned by `evidence`; it is the only thing that deletes from `field_values`.
- **`security definer`, `set search_path = ''`, fully qualified names** (`public.field_values`). It deletes where `workspace_id = old.workspace_id and record_table = tg_table_name and record_id = old.id`: every value comes from the deleted row, never from caller input or the session setting. `revoke all on function ... from public`; `mycrm_app` gets no `execute` (a trigger needs none).
- **RLS and the owner: checked, not assumed.** `field_values` has forced RLS and no delete policy, so a delete run by an owner that does not bypass RLS would match 0 rows without error and the record delete would succeed with its quotes left behind. The function therefore starts with `select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user` (inside the definer body `current_user` is the owner) and, if that is not true, raises `insufficient_privilege` (SQLSTATE 42501, message `evidence_delete_for_record: owner must bypass RLS`), so the record delete rolls back (EVD-65). If hosting gate #30 moves owners to a role like `mycrm_auth`, that role needs `bypassrls` or a delete policy for it on `field_values`, or every record delete fails closed; the builder adds a `docs/platform-notes.md` line next to the `accept_invitation` one.
- **Actor inside the definer body.** In the function `current_user` is the owner, not `mycrm_app`, so the `field_values` audit trigger takes its actor only from `app.actor_kind` / `app.actor_id` (set by `withWorkspace` for the record delete). The record delete itself is already refused without an actor by the `contacts`/`companies` audit trigger, which runs as `mycrm_app`. EVD-63 checks the actor comes from the session settings.
- **Ownership across capabilities.** The function is owned by `evidence` and is attached to tables owned by `records`. The migration says so in a comment above each `create trigger` (CLAUDE.md rule 9: only `evidence` writes `field_values`; `records` gains no write path).
- **Audit comes from the existing trigger.** `field_values`'s `audit_row_change` trigger must fire on delete (`after insert or update or delete`, as in migration 0007). The record delete sets the actor (`person`) via `withWorkspace`, and the trigger reads it inside the definer function. Audit rows hold ids and column names, never the quote (ADR-0010).
- **Fail closed.** If the evidence delete or its audit insert fails, the record delete rolls back: the record and its quotes both stay.
- **Company delete.** `contacts.company_id` is set to null by the records foreign key; contacts are not deleted, so contact evidence stays. Only the deleted record's own rows go.
- **Workspace delete.** The cascade from `workspaces` deletes every records table, which fires the trigger; it must not block workspace deletion (no actor set and not `mycrm_app`, so the audit trigger records `system`).
- **All five records tables, enforced by a test.** The migration attaches the trigger to `contacts`, `companies`, `deals`, `tasks` and `notes` (#58 is merged first; order #57, #58, then this change, as agreed on spec PR #92). EVD-60 asserts the trigger on each of those five tables and on every table in the exported `RECORD_TABLES`, so a records table later added to `RECORD_TABLES` without the trigger fails the build. `pipeline_stages` gets none (configuration, not a record).
- **Cascaded deletes fire the trigger too.** A deal, contact or company delete cascades its tasks and notes (#58, REC-26); the foreign-key cascade deletes those rows, so each row's `after delete` trigger removes its own evidence in the same transaction, with the same session actor (EVD-68). A contact or company delete only sets `deals.contact_id` / `deals.company_id` to null, so the deal and its evidence stay.
- **Duplicate merge later (US-0402).** Entity resolution (#97) and a future merge also delete contacts; a merge must move the loser's evidence rows to the winner before deleting it, or this trigger deletes them. Out of scope here; noted for that change.

## Data model

None new. Adds a function and five triggers; no table, column, policy or grant on a table changes. Retention: a record's evidence rows live exactly as long as the record. Existing rows: none. `mycrm_app` keeps select and insert only on `field_values` (EVD-06 unchanged).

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
- Function owner does not bypass RLS (e.g. after hosting gate #30): the function raises 42501 before deleting, so the record delete rolls back instead of silently leaving quotes (EVD-65).
- A records table in `RECORD_TABLES` without the trigger: EVD-60 fails the build.
- Another workspace's rows with the same `record_id`: untouched, the filter includes `workspace_id` (EVD-64).
- Altered search path: `search_path = ''` and qualified names stop shadowing.

## Alternatives

- The records `DELETE` route calls the evidence store afterwards: needs a delete grant on an append-only table, a cross-capability call, and can leave quotes behind if the second call fails.
- `on delete cascade` foreign key from `field_values`: the target is polymorphic across tables (no FK, #64), and a cascade gives no named audited path.
- Leave it to the later GDPR tooling item: rejected by the architect; quotes from mail would persist after a member deletes the record.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0004 (evidence belongs to a value; when the record goes, so does its evidence) and ADR-0010 (deletes are audited, log stays append-only). No new ADR.
