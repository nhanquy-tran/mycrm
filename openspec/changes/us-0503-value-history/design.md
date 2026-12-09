# Design: value history API and panel

- **One read route added to #68's module, role `viewer`** (the GET default in `sessionAndRole`; no explicit role check). #68 creates `apps/api/src/capabilities/evidence/routes.ts` with `evidenceRoutes(pool)` and mounts it in `app.ts`; this change adds the history route to that router: no new file, no second mount, no `app.ts` edit. The route runs under `withWorkspace` imported from `../workspaces`; the `workspace_id` comes from the session, never the URL.
- **Fields are an allow-list, keyed by the record view's property name.** `contacts`: firstName, lastName, email, phone, title; `companies`: name, domain: the contact and company view property names, the same key #68's "Why?" popover sends as `field`. This is the one stored key for a field in both `field_values.field` and `person_edits.field` (EVD-38): the column name (`first_name`) is never a key. The evidence capability owns this rule; no camelCase-to-column map exists anywhere. This change enforces it on the read side only; the write side is #118's (see Failure modes). An unknown table or field (including a column name such as `first_name`) is 404 `not_found`, like a non-uuid `:id`, all before any query.
- **History is the union of both tables, as #64's design says.** One query: `field_values` rows as `kind 'ai'` `union all` `person_edits` rows (#65) as `kind 'person'`, each branch filtered by `record_table`, `record_id`, `field` and the cursor and limited to `limit + 1`, then the union ordered `created_at desc, id desc` and limited to `limit + 1`. Both ids are `gen_random_uuid()`, so `(created_at, id)` is unique across the union. Person edits appear whether or not a later AI value exists, so the edit that wins is always in the list.
- **No record existence check.** The route reads only the two evidence tables; a record that does not exist, was deleted or belongs to another workspace yields `200` with an empty page (RLS hides other workspaces; reading `contacts` would cross into the records capability's table).
- **Keyset pagination** `limit` 1..100 (default 20), cursor `base64url("<time>|<id>")`, where `<time>` is written by SQL as `to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` (UTC, always six fractional digits, so it round-trips at microsecond precision and paging never repeats or skips a row; not `created_at::text`, whose format has a space and a short offset). The cursor is checked before any query: it must decode, the time must match `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$` and the id must be a uuid; both go to SQL as parameters. A malformed cursor is 400 `invalid_cursor` (never a cast error inside SQL, which would be 503). Malformed limit is 400 `invalid_request`. Response `{ items: HistoryEntry[], next: string | null }`.
- **`HistoryEntry`** is a union discriminated on `kind`. `kind: "ai"`: `{ id, kind, value: string | null, sourceType, sourceId, quote, model, task, confidence: number, createdAt }`; `confidence` is `Number(...)` (pg returns numeric as string). `kind: "person"`: `{ id, kind, value: string | null, editedBy: string | null, createdAt }`, with no quote, model, task or confidence; a null value is a person clearing the field.
- **Quote is mail text, so it is data.** The panel renders it as plain text in a quoted block; never as HTML or markdown, and nothing from it is logged. The route does not log rows, error bodies hold only the error code, and every response (200 and errors) sends `cache-control: no-store`, as #68's route does, since it carries quotes and editor uuids.
- **Failure:** any database error is 503 `unavailable` (one query, so a failure in either table fails the whole page; never an AI-only page); the panel shows an alert with Retry and no stale entries.
- **Panel:** `ValueHistoryPanel({ table, id, field, label })` fetches page one on open, lists entries newest first. An AI entry shows value or "(empty)", confidence as a percentage, model, source type, time and quote; a person entry shows value or "(empty)", "Edited by a person" and time. "Load more" while `next` is set (a failed load more keeps shown entries and adds an inline alert); the empty state "No values for this field yet." The "History" button sits right after #68's "Why?" button in the same field row, on the same fields; each toggles one panel below the row, only one history panel is open at a time, and it does not interact with the popover. Styling reuses `.table`, `.button`, `.alert`, `.muted`; no new CSS.

## Wiring

- Forms: None (read only). The panel calls `history(table, id, field, cursor?)`, added to #68's `createEvidenceApi` (extended, not created); success renders entries, failure renders the alert with Retry.
- Navigation: reached from the "History" button next to #68's "Why?" button on the contact (first name, last name, email, phone, title) and company (name, domain) detail fields (#59); no new route or nav item.

## Access

- Read: every signed-in role via `GET /records/:table/:id/fields/:field/history`; the `field_values` (#64) and `person_edits` (#65) RLS select policies limit rows to the session's workspace.
- Write: none.
- Filter: each branch of the union adds `record_table`, `record_id` and `field` to the RLS-scoped read.
- Volume: one record field, paged at most 100 per request; each branch and the union read `limit + 1` in SQL, served by the `(workspace_id, record_table, record_id, field, created_at ...)` indexes of both tables (the `field_values` index has no `id`, so the `id` tie-break sorts in memory over one field's rows); no aggregate.
- Access columns: `workspace_id` (set from the session by the RLS context, unchanged here). `edited_by` is shown as stored; this change cannot change it.

## Data model

None. Reads `field_values` (owner: evidence, #64) and `person_edits` (owner: evidence, #65); no new table, column, grant or retention change. Rows of a deleted record are removed by #96's `evidence_delete_for_record()` trigger (on `contacts`, `companies`, `deals`, `tasks` and `notes`; #65 extends it to `person_edits`), so the history of a deleted record is empty. This route serves only `contacts` and `companies`.

## Contracts

New `HistoryEntry` (discriminated union) and `HistoryPage` in `packages/shared`, next to #68's evidence type; the route is new, so no installed extension or device is affected. The editor is a user uuid only, no name or email; showing a name later needs a read through the workspaces capability's `index.ts`.

## Failure modes

- Database or pool failure, in either table: 503, no partial body. Non-uuid id, unknown table or field: 404 before any query. Bad limit or cursor: 400 before any query. No session: 401 (existing middleware).
- Quote text containing markup never executes (rendered as text).
- Wrong stored field key: the write side is enforced by #118 ("Record edits by a person are locked, and AI writes respect the lock"), whose evidence field allow-list per record table, keyed by view property name, makes `insertValue` and `recordPersonEdit` reject any other field. Until #118 lands, only #68 and this change read these keys and nothing writes person edits (#118 wires `recordPersonEdit`), so `kind: "person"` entries exist only in tests, created by direct inserts into `person_edits`; this change adds no writer. Not a `Depends on`: this change reads correctly with or without #118.

## Alternatives

- Keep this change AI-only and let #65 add person entries later: #65's spec leaves the full history to this change, so person edits would have no owner and ADR-0004's history would be incomplete; rejected.
- Store column names (first_name) and map from the page keys: #68 (built first) already sends the property name, so both buttons would need a map and one missed map hides values; one key with no map is simpler.
- Two queries (one per table) merged in code: paging across two cursors is error-prone; one SQL union keeps one keyset.
- Extend the store's list read with pagination: the store returns the whole field and only the AI table; rejected for the same paging reason (a field grows with every capture).

## ADR impact

Follows ADR-0001 (tenant RLS) and ADR-0004 (full history with person edits; evidence visible in one click). No new or changed ADR.
