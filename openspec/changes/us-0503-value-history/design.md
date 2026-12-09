# Design: value history API and panel

- **One read route, role `viewer`** (the GET default in `sessionAndRole`; no explicit `requireRole`). `evidenceRoutes(pool)` runs under `withWorkspace` imported from `../workspaces`; the `workspace_id` comes from the session, never the URL.
- **Fields are an allow-list.** `contacts`: `first_name`, `last_name`, `email`, `phone`, `title`, `company_id`; `companies`: `name`, `domain` (the column names, as `field_values.field` stores them). An unknown table or field is 404 `not_found`, like a non-uuid `:id`, all before any query.
- **No record existence check.** The route reads only `field_values`; a record that does not exist, was deleted or belongs to another workspace yields `200` with an empty page (RLS hides other workspaces; reading `contacts` would cross into the records capability's table).
- **Keyset pagination** `order by created_at desc, id desc`, `limit` 1..100 (default 20), cursor `base64url("<created_at::text>|<id>")`, `limit + 1` read to find `next`. Malformed limit 400 `invalid_request`, malformed cursor 400 `invalid_cursor`. Response `{ items: HistoryEntry[], next: string | null }`.
- **`HistoryEntry`** = `{ id, kind: "ai", value: string | null, sourceType, sourceId, quote, model, task, confidence: number, createdAt }`. `confidence` is `Number(...)` (pg returns numeric as string). `kind` exists so US-0502 can add `"person"` entries without breaking clients.
- **Quote is mail text, so it is data.** The panel renders it as plain text in a quoted block; never as HTML or markdown, and nothing from it is logged. The route does not log rows.
- **Failure:** any database error is 503 `unavailable`; the panel shows an alert with Retry and no stale entries.
- **Panel:** `ValueHistoryPanel({ table, id, field, label })` fetches page one on open, lists entries (value or "(empty)", confidence as a percentage, model, source type, time, quote), has "Load more" while `next` is set (a failed load more keeps shown entries and adds an inline alert), and the empty state "No AI-written values for this field yet." Each detail field row toggles one panel; only one is open at a time. Styling reuses `.table`, `.button`, `.alert`, `.muted`; no new CSS.

## Wiring

- Forms: None (read only). The panel calls `createEvidenceApi(...).history(table, id, field, cursor?)`; success renders entries, failure renders the alert with Retry.
- Navigation: reached from the "History" button on each field of the contact and company detail pages (#59); no new route or nav item.

## Access

- Read: every signed-in role via `GET /records/:table/:id/fields/:field/history`; the `field_values` RLS select policy limits rows to the session's workspace.
- Write: none.
- Filter: the query adds `record_table`, `record_id` and `field` to the RLS-scoped read.
- Volume: one record field, paged at most 100 per request with `limit + 1` read in SQL; no aggregate.
- Access columns: `workspace_id` (set from the session by the RLS context, unchanged here).

## Data model

None. Reads `field_values` (owner: evidence, #64); no new table, column, grant or retention change.

## Contracts

New `HistoryEntry` and `HistoryPage` in `packages/shared`; the route is new, so no installed extension or device is affected.

## Failure modes

- Database or pool failure: 503, no partial body. Non-uuid id, unknown table or field: 404 before any query. Bad limit or cursor: 400. No session: 401 (existing middleware).
- Quote text containing markup never executes (rendered as text).

## Alternatives

- Extend `listValues` with pagination and call it from the route: reuses the store, but the store returns the whole field; a history read needs keyset paging, so the route queries with `withWorkspace` directly. Simpler option rejected: no paging (a field grows with every capture).

## ADR impact

Follows ADR-0001 (tenant RLS), ADR-0004 (evidence visible in one click; person edits join in US-0502). No new or changed ADR.
