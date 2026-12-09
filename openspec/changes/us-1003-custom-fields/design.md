## Decisions

- **Keys.** `key` is trimmed and lower-cased, matches `^[a-z][a-z0-9_]{0,39}$`; `label` is trimmed, 1-100 characters. Unique per `(workspace_id, object, key)` by a unique index; two concurrent creates give one 201 and one 409. A key equal to a built-in field name of that object (any in `RECORD_FIELDS`, view or column spelling) is rejected 400.
- **Choices.** `choices` is 1-20 trimmed, distinct, non-empty strings of at most 100 characters, required for `choice` and rejected (400) for other types; a database check enforces it.
- **Cap.** At most 50 definitions per `(workspace, object)`, enforced by a before-insert trigger that takes `pg_advisory_xact_lock` on the pair; over the cap answers 409 `limit_reached`.
- **Values** are stored as text and checked in `validateCustomValue` by the definition's type: `text` trimmed 1-1000 characters; `number` matches `^-?\d{1,12}(\.\d{1,6})?$`; `date` is `YYYY-MM-DD` and a real calendar date; `choice` is one of the choices. `null` clears (the row is deleted). A set is `insert ... on conflict (definition_id, record_id) do update`, after `select ... for update` on the record row in the caller's workspace.
- **Deleting a definition** needs the body `{ "confirmKey": "<key>" }` equal to its key, otherwise 400 `confirmation_required`. It deletes the definition and, by `on delete cascade`, every value of it; the audit log keeps each delete. Nothing earned or derived hangs off a custom value.
- **Deleting a record** deletes its custom values in the same transaction through an after-delete trigger on the three tables (plain trigger, no security definer: `mycrm_app` has the delete policy on `custom_field_values`).
- **Routes and statuses**, mounted at `/customisation`:
  - `POST /customisation/fields` and `DELETE /customisation/fields/:id` need `admin`; `GET /customisation/fields?object=` needs `viewer`.
  - `PUT /customisation/values/:object/:recordId/:key` (body `{ value }`) needs `member`; `GET /customisation/values/:object/:recordId` needs `viewer` and returns every definition of the object with its value or `null`.
  - Malformed body, key, object or value 400 `invalid_request`; a non-uuid `:id` or `:recordId` is 404 before any query; unknown definition, missing or other-workspace record 404 `not_found`; duplicate key 409 `duplicate`; role refusal 403; no session 401; database failure 503 `unavailable` with no row written.
- **Empty inputs.** A `null` value clears the field; a record with no values returns every definition with `value: null`.
- Values are typed by people and never reach a prompt in this change.

## Data model

- `custom_field_definitions(id, workspace_id, object, key, label, type, choices text[], created_at)`; `object in ('contacts','companies','deals')`, `type in ('text','number','date','choice')`, the checks above, unique `(workspace_id, object, key)`, unique `(id, workspace_id)`.
- `custom_field_values(id, workspace_id, definition_id, record_id, value, updated_by, updated_at)`; foreign key `(definition_id, workspace_id)` to the definition `on delete cascade`; unique `(definition_id, record_id)`; `value` not blank.
- Both tables: `-- owner: customisation`, `workspace_id` tenant column, ENABLE and FORCE RLS with the `app.workspace_id` policy for select, insert and delete (definitions have no update policy: immutable) plus update (values), grants to `mycrm_app` as policies, the ADR-0010 audit trigger, and an isolation-harness fixture in `packages/db/src/isolation.db.test.ts`.
- Existing rows: none, no seeds. Retention: a value lives and dies with its record or definition.

## Contracts

- New shared types `FieldDefinition` and `CustomValue` in `packages/shared/src/index.ts` (additive). No change to existing routes or the extension API.

## Failure modes

- Any database error answers 503 and writes nothing (one transaction per request). If the record-delete trigger fails, the record delete aborts, so values never silently outlive a record.
- A failing role or session check refuses (403/401) before any query.

## Alternatives

- A JSONB `custom` column on each record table: simpler, but types are not enforceable per key and removing a definition cannot cleanly remove its values. Not chosen.
- Route custom values through the evidence ledger now: needs the static EVD-70 allow-list to become dynamic, a larger change to a high-risk capability. Deferred.

## ADR impact

Follows ADR-0010 (audit trigger) and ADR-0004 (no AI-written value here, so no evidence; a person is the only writer). No new or changed ADR: custom values are ordinary tenant data of the same class as contact columns.

## Access

- Read: any member of the workspace (viewer and up) reads definitions and values; RLS `workspace_id = app.workspace_id` enforces it.
- Write: definitions are inserted and deleted by admins only (route role); values are written by members and admins, and deleted by them, by the definition cascade or by the record-delete trigger.
- Filter: every query runs inside `withWorkspace` and also filters on the object or record id.
- Volume: definitions are capped at 50 per object, so values per record are at most 50 and no read passes 1000 rows; no pagination.
- Access columns: `workspace_id` and `updated_by`; neither is editable by the caller (taken from the session).
