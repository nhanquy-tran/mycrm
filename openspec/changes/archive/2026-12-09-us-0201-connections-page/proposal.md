Story: US-0201
Feature: F-02
Implements #116
Depends on: #17, #101
Touches: onboarding, apps/web

# Connections settings page: connect, disconnect with impact dialog and confirm

## Why

The connect callback already redirects to `/settings/connections`, but no page in `apps/web` shows connections or disconnects. #101 (change `us-0304-disconnect-purge`, not merged yet) adds `GET /connections/google/impact` and `DELETE /connections/google?confirm=true` answering `{ revoked, purged }`; this page is built only after #101 is merged and never adds those routes itself. The architect asked for the page on spec PR #106.

## What changes

- A `/settings/connections` page (`ConnectionsPage`) listing the signed-in member's mailbox connections, a Connect Google button, and Disconnect through a dialog that names what will be purged before it sends `DELETE ...?confirm=true`.
- A `createConnectionsApi` client (`ConnectionsApi`) over the list and start routes on main and the impact and delete routes from #101; no API change in this change.
- Route in `Root`, link in `WorkspaceHeader`.

## Out of scope

- Any API, database or `packages/shared` change (the impact and confirmed delete routes belong to #101); sync or backfill state (#77), so this change does not depend on it; other providers than Google; choosing which calendars or labels sync; an admin disconnecting another member's mailbox.
- The issue text says `DELETE /connections/:id`; the API identifies a connection by provider for the session user (`/connections/google`, ONB-07) and the list carries no id, so the page uses that route.

## Impact

- New: `apps/web/src/ConnectionsPage.tsx` and its test, `ConnectionsApi` in `apps/web/src/api.ts`.
- Changed: `apps/web/src/Root.tsx`, `apps/web/src/WorkspaceHeader.tsx`, `apps/web/src/styles.css` (dialog and banner classes).
