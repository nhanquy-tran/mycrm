Story: US-0105
Feature: F-01
Implements #11
Depends on: #5, #10, #25
Touches: workspaces, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/WorkspaceHeader.test.tsx, apps/web/src/AuditPage.tsx, apps/web/src/AuditPage.test.tsx, apps/web/src/api.ts, apps/web/src/api.test.ts, apps/web/src/styles.css

# Audit log page with filters

## Why

The audit log (#10) records every write by people, agents and the system. Admins need to read it without SQL: who or what changed which record, and when (US-0105).

## What changes

- An Audit log page at `/audit`, inside the shell of #5, for admins. It lists events newest first from `GET /api/audit`: time, actor (person name, "Agent" or "System"), operation, table, row id and changed columns.
- Filters: actor kind, table and a date range. Filters live in the page URL's query string, so a filtered view can be reloaded or shared with another admin.
- "Load more" fetches the next page with the cursor from the API.
- An "Audit log" link in the header for admins. Members and viewers who open `/audit` see "Only admins can see the audit log." and no events.
- Clear empty, loading and error states; on an API error the page shows no stale rows.

## Out of scope

- Any API or database change (the route comes from #10).
- Filtering by a specific person (needs a member list; later item), export, live updates.
- Links from an event to the changed record (records arrive in F-06).

## Impact

- `apps/web/src/` (new `AuditPage.tsx`, `auditEvents` in `api.ts`, `/audit` in `Root.tsx`, the admin link in `WorkspaceHeader.tsx`, a `.table` rule in `styles.css`) and their tests. #25 (invitation pages) changes `Root.tsx`, `WorkspaceHeader.tsx` and `api.ts` first: it adds the Members route, link and invitation calls, and this change depends on it, so the Audit log route, link and call are added to what #25 left on main.
