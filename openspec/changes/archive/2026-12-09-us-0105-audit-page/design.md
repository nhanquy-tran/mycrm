# Design: audit log page

Builds on #5 (`Root` path routing, header, `createApiClient`, `styles.css`, the `MeResponse` role) and #10 (`GET /api/audit`, `AuditEventView`, cursor paging).

- The page reads `actorKind`, `table`, `from` and `to` from `window.location.search` on mount and fetches the first page. Changing a filter updates the query string with `history.replaceState` and refetches from the first page; it never appends to the old list.
- The date inputs are days; `from` becomes the start of that day and `to` the end of that day in the browser's time zone, sent as ISO 8601.
- The table filter is a select of the audited tables the page knows (`workspaces`, `workspace_members`, `invitations`) plus "All"; unknown values from the URL fall back to "All".
- Actor column: `actorName` for a person, "Former member" when a person's name is null, "Agent" or "System" by kind. Changed columns render as a comma-separated list; empty for deletes. Times use `Intl.DateTimeFormat` with date and time.
- States: loading shows "Loading..." and no rows; error (network, 5xx, unreadable JSON) shows an `.alert` with Retry and clears rows; 403 shows the admins-only message; an empty result shows "No events match these filters."; "Load more" shows only when `nextCursor` is not null, and a failed load-more keeps the rows already shown and shows an inline `.alert`.
- Role gating in the web is convenience only: the API's `requireRole('admin')` (#7, #10) is the control. The page decides from `MeResponse.role`; the header link shows only for `admin`.
- The API client gains one `auditEvents(query)` call that never throws, in the style of #5's client: it resolves `{ kind: "ok", events, nextCursor } | { kind: "forbidden" } | { kind: "error" }` (403 is forbidden; 400, 5xx, network errors and unreadable JSON are error). It always sends `limit=50`. A 401 is error here too; the shell's `/api/me` check of #5 handles signed-out visitors.

## Wiring

- Forms: the filter bar (actor kind select, table select, from and to date inputs, Clear) has no submit; each change calls `GET /api/audit` with the filters and replaces the list; failure shows the error state. "Load more" calls `GET /api/audit` with `before=<nextCursor>` and appends; failure shows an inline alert and keeps the list.
- Navigation: `Root` adds `/audit` inside the shell; the header shows an "Audit log" link to `/audit` for admins; members and viewers who open the URL see the admins-only message. Styling uses `.page`, `.button`, `.alert` and `.muted` from `apps/web/src/styles.css` plus a `.table` rule added there.

## Access

- Read: the page reads only `GET /api/audit`, which allows admins of the session's workspace (#10, RLS on `audit_events`).
- Write: none.
- Filter: the API applies the session workspace; the page sends only actor kind, table, date range and cursor.
- Volume: at most 100 rows per request (the page asks for 50); more only through "Load more".
- Access columns: none in the web; the role is read from `/api/me` for display only.

## Data model

None. No table, column or stored data; the page keeps filters only in the URL.

## Contracts

Consumes `GET /api/audit` from #10 (`events`, `nextCursor`, 400, 403, 503) and `GET /api/me` from #4. No API or shared type change.

## Failure modes

- Network error, 5xx or unreadable JSON: error state with Retry, no rows.
- 403: admins-only message, no rows.
- 400 from a hand-edited URL: error state; Clear resets the filters.
- Load more fails: inline alert, rows already shown stay.

## Alternatives

- Client-side filtering of one big fetch: simpler, but the log can hold thousands of events; the API already filters and pages in SQL.
- A router library for query-string state: no new dependency for one page.

## ADR impact

Follows ADR-0001 and ADR-0008. No new ADR.
