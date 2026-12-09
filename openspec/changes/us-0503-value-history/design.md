# Design: value history API and panel

- **One read route, role `viewer`** (the GET default in `sessionAndRole`; no explicit `requireRole`). `evidenceRoutes(pool)` runs under `withWorkspace` imported from `../workspaces`; the `workspace_id` comes from the session, never the URL.
- **Fields are an allow-list.** `contacts`: `first_name`, `last_name`, `email`, `phone`, `title`, `company_id`; `companies`: `name`, `domain` (the column names, as `field_values.field` and `person_edits.field` store them). An unknown table or field is 404 `not_found`, like a non-uuid `:id`, all before any query. The detail pages use camelCase keys (`firstName`); one map in the web client turns a page key into the column name, and EVD-36 tests it.
- **History is the union of both tables, as #64's design says.** One query: `field_values` rows as `kind 'ai'` `union all` `person_edits` rows (#65) as `kind 'person'`, each branch filtered by `record_table`, `record_id`, `field` and the cursor and limited to `limit + 1`, then the union ordered `created_at desc, id desc` and limited to `limit + 1`. Both ids are `gen_random_uuid()`, so `(created_at, id)` is unique across the union. Person edits appear whether or not a later AI value exists, so the edit that wins is always in the list.
- **No record existence check.** The route reads only the two evidence tables; a record that does not exist, was deleted or belongs to another workspace yields `200` with an empty page (RLS hides other workspaces; reading `contacts` would cross into the records capability's table).
- **Keyset pagination** `limit` 1..100 (default 20), cursor `base64url("<created_at::text>|<id>")`. The cursor is checked before any query: it must decode, the time must match a strict ISO-8601 timestamp regex and the id must be a uuid; both go to SQL as parameters. A malformed cursor is 400 `invalid_cursor` (never a cast error inside SQL, which would be 503). Malformed limit is 400 `invalid_request`. Response `{ items: HistoryEntry[], next: string | null }`.
- **`HistoryEntry`** is a union discriminated on `kind`. `kind: "ai"`: `{ id, kind, value: string | null, sourceType, sourceId, quote, model, task, confidence: number, createdAt }`; `confidence` is `Number(...)` (pg returns numeric as string). `kind: "person"`: `{ id, kind, value: string | null, editedBy: string | null, createdAt }`, with no quote, model, task or confidence; a null value is a person clearing the field.
- **Quote is mail text, so it is data.** The panel renders it as plain text in a quoted block; never as HTML or markdown, and nothing from it is logged. The route does not log rows, and error bodies hold only the error code.
- **Failure:** any database error is 503 `unavailable` (one query, so a failure in either table fails the whole page; never an AI-only page); the panel shows an alert with Retry and no stale entries.
- **Panel:** `ValueHistoryPanel({ table, id, field, label })` fetches page one on open, lists entries newest first. An AI entry shows value or "(empty)", confidence as a percentage, model, source type, time and quote; a person entry shows value or "(empty)", "Edited by a person" and time. "Load more" while `next` is set (a failed load more keeps shown entries and adds an inline alert); the empty state "No values for this field yet." Each detail field row toggles one panel; only one is open at a time. Styling reuses `.table`, `.button`, `.alert`, `.muted`; no new CSS.

## Wiring

- Forms: None (read only). The panel calls `createEvidenceApi(...).history(table, id, field, cursor?)`; success renders entries, failure renders the alert with Retry.
- Navigation: reached from the "History" button on each field of the contact and company detail pages (#59); no new route or nav item.

## Access

- Read: every signed-in role via `GET /records/:table/:id/fields/:field/history`; the `field_values` (#64) and `person_edits` (#65) RLS select policies limit rows to the session's workspace.
- Write: none.
- Filter: each branch of the union adds `record_table`, `record_id` and `field` to the RLS-scoped read.
- Volume: one record field, paged at most 100 per request; each branch and the union read `limit + 1` in SQL, served by the `(workspace_id, record_table, record_id, field, created_at ...)` indexes of both tables; no aggregate.
- Access columns: `workspace_id` (set from the session by the RLS context, unchanged here). `edited_by` is shown as stored; this change cannot change it.

## Data model

None. Reads `field_values` (owner: evidence, #64) and `person_edits` (owner: evidence, #65); no new table, column, grant or retention change. Rows of a deleted record are removed by #96 and #65, so the history of a deleted record is empty.

## Contracts

New `HistoryEntry` (discriminated union) and `HistoryPage` in `packages/shared`; the route is new, so no installed extension or device is affected.

## Failure modes

- Database or pool failure, in either table: 503, no partial body. Non-uuid id, unknown table or field: 404 before any query. Bad limit or cursor: 400 before any query. No session: 401 (existing middleware).
- Quote text containing markup never executes (rendered as text).

## Alternatives

- Keep this change AI-only and let #65 add person entries later: #65's spec leaves the full history to this change, so person edits would have no owner and ADR-0004's history would be incomplete; rejected.
- Two queries (one per table) merged in code: paging across two cursors is error-prone; one SQL union keeps one keyset.
- Extend `listValues` with pagination: the store returns the whole field and only the AI table; rejected for the same paging reason (a field grows with every capture).

## ADR impact

Follows ADR-0001 (tenant RLS) and ADR-0004 (full history with person edits; evidence visible in one click). No new or changed ADR.
