## Decisions

- **Keys.** `key` is trimmed and lower-cased, matches `^[a-z][a-z0-9_]{0,39}$`; `label` is trimmed, 1-100 characters. Unique per `(workspace_id, object, key)` by a unique index; two concurrent creates give one 201 and one 409. A key equal to a built-in field name of that object (any in `RECORD_FIELDS`, view or column spelling) is rejected 400.
- **Choices.** `choices` is 1-20 trimmed, distinct, non-empty strings of at most 100 characters, required for `choice` and rejected (400) for other types; a database check enforces it.
- **Cap.** At most 50 definitions per `(workspace, object)`, enforced by a before-insert trigger that takes `pg_advisory_xact_lock` on the pair; over the cap answers 409 `limit_reached`.
- **Values** are stored as text and checked in `validateCustomValue` by the definition's type: `text` trimmed 1-1000 characters; `number` matches `^-?\d{1,12}(\.\d{1,6})?$`; `date` is `YYYY-MM-DD` and a real calendar date; `choice` is one of the choices. `null` clears (the row is deleted). A set is `insert ... on conflict (definition_id, record_id) do update`, after `select ... for update` on the record row in the caller's workspace.
- **Allow-list and locks of #118.** Custom values use the evidence field name `custom.<key>` (the key as stored; the dot keeps it apart from the view names, which never contain one). On the same client and transaction as the value write, the set or clear calls the evidence transaction form's person-edit write with the record table, record id, `custom.<key>`, the stored value (or `null` for a clear) and the session person as editor. A failing edit insert rolls the value write back and answers 503. Evidence accepts `custom.<key>` only for the person-edit write and the winner read, and only when the key matches the definition key pattern; that check runs before any query. Whether the definition exists is checked by customisation under the record row lock, before the edit is written. The records AI write path (applyAiValue) keeps its fixed field map, so it still rejects every custom field.
- **Deleting a definition** needs the body `{ "confirmKey": "<key>" }` equal to its key, otherwise 400 `confirmation_required`. It deletes the definition and, by `on delete cascade`, every value of it; the audit log keeps each delete. Its person edits stay in the evidence ledger as history (evidence owns them and `mycrm_app` has no delete on them). Nothing earned or derived hangs off a custom value.
- **Deleting a record** deletes its custom values in the same transaction through an after-delete trigger on the three tables (plain trigger, no security definer: `mycrm_app` has the delete policy on `custom_field_values`). The existing evidence trigger already removes the record's person edits.
- **Merging contacts.** Customisation exports `moveCustomValues(client, object, fromId, toId)` from its `index.ts`. On the caller's transaction client, for each definition where the kept record (`toId`) has no value, it re-points the dropped record's value to the kept record (`update ... set record_id = toId ... returning`), then records a person edit `custom.<key>` on the kept record for each moved value with the value's `updated_by` as editor, so the moved value stays locked. Where both have a value the kept record's value wins (a person's edit wins, ADR-0004) and the dropped value is removed by the record-delete trigger. Records' `mergeContacts` calls it with `contacts` before its `delete from contacts`; its signature does not change, so the entity-resolution accept route is untouched. Any failure throws and the caller's merge transaction rolls back. ENT-35 still holds: the kept contact's existing values and evidence do not change; it only gains moved custom values and their edits, as it gains moved deals.
- **Routes and statuses**, mounted at `/customisation`:
  - `POST /customisation/fields` and `DELETE /customisation/fields/:id` need `admin`; `GET /customisation/fields?object=` needs `viewer`.
  - `PUT /customisation/values/:object/:recordId/:key` (body `{ value }`) needs `member`; `GET /customisation/values/:object/:recordId` needs `viewer` and returns every definition of the object with its value or `null`.
  - Malformed body, key, object or value 400 `invalid_request`; a non-uuid `:id` or `:recordId` is 404 before any query; unknown definition, missing or other-workspace record 404 `not_found`; duplicate key 409 `duplicate`; role refusal 403; no session 401; database failure (including the person-edit insert) 503 `unavailable` with no row written.
- **Empty inputs.** A `null` value clears the field (and records a person edit with value `null`, a lock on empty); a record with no values returns every definition with `value: null`.
- Values are typed by people and never reach a prompt in this change.

## Lead decisions

- **Allow-list by modifying EVD-71, not a new ID.** The issue allocates CUS-01..09 for new requirements; the allow-list rule of #118 lives in EVD-71, so it is changed in place (MODIFIED) rather than restated under a CUS ID.
- **AI evidence for custom fields stays rejected.** The safest reading of "values go through the allow-list and locks": people write custom values and lock them now; no AI path is opened. The follow-up that adds AI-written custom values widens the allow-list for AI evidence and applyAiValue.
- **Moved values keep their author.** A moved value's lock names the person who typed it (`updated_by`), not the member who accepted the merge, so the merge signature stays as it is. `updated_by` is therefore `not null` (users are never deleted today; a future user deletion must handle it).
- **Person edits outlive a deleted definition.** They are history owned by evidence. The follow-up AI writer must ignore edits older than the definition's `created_at`, so recreating a key does not inherit an old lock.
- **No web surface here.** The settings page and record-page fields are already #185 (depends on #184); see Wiring.

## Wiring

- Forms: None in this change. The definition settings page and the custom fields on record pages are #185, which depends on this issue.
- Navigation: None.

## Data model

- `custom_field_definitions(id, workspace_id, object, key, label, type, choices text[], created_at)`; `workspace_id uuid not null references workspaces(id) on delete cascade`; `object in ('contacts','companies','deals')`, `type in ('text','number','date','choice')`, the checks above, unique `(workspace_id, object, key)`, unique `(id, workspace_id)`.
- `custom_field_values(id, workspace_id, definition_id, record_id, value, updated_by, updated_at)`; `workspace_id uuid not null references workspaces(id) on delete cascade`; `updated_by uuid not null references users(id)`; foreign key `(definition_id, workspace_id)` to the definition `on delete cascade`; unique `(definition_id, record_id)`; `value` not blank. `record_id` has no foreign key (it names a contact, company or deal); the record-delete trigger and `moveCustomValues` keep it valid.
- Both tables: `-- owner: customisation`, ENABLE and FORCE RLS with the `app.workspace_id` policy for select, insert and delete (definitions have no update policy: immutable) plus update (values), grants to `mycrm_app` as policies, the ADR-0010 audit trigger, and an isolation-harness fixture in `packages/db/src/isolation.db.test.ts`.
- Person edits for custom fields go to the existing evidence table `person_edits`; no change to it.
- Existing rows: none, no seeds. Retention: a value lives and dies with its record or definition, and moves with a merged contact.

## Contracts

- New shared types `FieldDefinition` and `CustomValue` in `packages/shared/src/index.ts` (additive). No change to existing routes or the extension API.
- Customisation `index.ts` exports the routes and `moveCustomValues`. Records calls it only through that index; customisation imports evidence and workspaces only through their indexes and never imports records, so there is no cycle.
- Evidence: the allow-list check accepts `custom.<key>` for the person-edit write and the winner read (EVD-71). The exported names do not change.

## Failure modes

- Any database error, including the person-edit insert, answers 503 and writes nothing (one transaction per request). If the record-delete trigger fails, the record delete aborts, so values never silently outlive a record.
- If `moveCustomValues` or its person-edit insert fails, the merge transaction rolls back: no contact is deleted and no value is lost.
- A failing role or session check refuses (403/401) before any query. An invalid custom field name is rejected by evidence before any query.

## Alternatives

- A JSONB `custom` column on each record table: simpler, but types are not enforceable per key and removing a definition cannot cleanly remove its values. Not chosen.
- Copy custom values onto the kept contact in the entity-resolution accept route: puts a customisation write in another capability and misses other callers of the merge. Not chosen.
- Let evidence read the definitions table to decide the allow-list: evidence would depend on customisation's table; the format check plus the definition check under the row lock gives the same guarantee. Not chosen.

## ADR impact

Follows ADR-0010 (audit trigger), ADR-0001 (RLS) and ADR-0004 (a person's edit wins: every custom value write and every merged value records a person edit; the kept contact's value wins a merge). No new or changed ADR: custom values are ordinary tenant data of the same class as contact columns.

## Access

- Read: any member of the workspace (viewer and up) reads definitions and values; RLS `workspace_id = app.workspace_id` enforces it.
- Write: definitions are inserted and deleted by admins only (route role); values are written by members and admins, and deleted by them, by the definition cascade or by the record-delete trigger; the contact merge (member, entity-resolution accept route) re-points values through `moveCustomValues`.
- Filter: every query runs inside `withWorkspace` and also filters on the object or record id.
- Volume: definitions are capped at 50 per object, so values per record are at most 50 and no read passes 1000 rows; no pagination.
- Access columns: `workspace_id` and `updated_by`; neither is editable by the caller (taken from the session).
