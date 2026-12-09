Story: US-0201
Feature: F-02
Implements #116
Depends on: #17, #101
Touches: onboarding, apps/web

# Connections settings page: connect, disconnect with impact dialog and confirm

## Why

The connect callback already redirects to `/settings/connections`, and #101 added `GET /connections/google/impact` and `DELETE /connections/google?confirm=true`, but no page in `apps/web` calls them. The architect asked for the page on spec PR #106.

## What changes

- A `/settings/connections` page (`ConnectionsPage`) listing the signed-in member's mailbox connections, a Connect Google button, and Disconnect through a dialog that names what will be purged before it sends `DELETE ...?confirm=true`.
- A `createConnectionsApi` client (`ConnectionsApi`) over the existing routes; no API change.
- Route in `Root`, link in `WorkspaceHeader`.

## Out of scope

- Any API, database or `packages/shared` change; other providers than Google; choosing which calendars or labels sync; an admin disconnecting another member's mailbox.
- The issue text says `DELETE /connections/:id`; the API identifies a connection by provider for the session user (`/connections/google`, ONB-07) and the list carries no id, so the page uses that route.

## Impact

- New: `apps/web/src/ConnectionsPage.tsx` and its test, `ConnectionsApi` in `apps/web/src/api.ts`.
- Changed: `apps/web/src/Root.tsx`, `apps/web/src/WorkspaceHeader.tsx`, `apps/web/src/styles.css` (dialog and banner classes).
