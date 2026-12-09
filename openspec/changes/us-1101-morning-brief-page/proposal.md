Depends on: #188
Touches: briefs, workspaces, apps/web/src/Root.tsx, apps/web/src/api.ts, apps/web/src/WorkspaceHeader.tsx, apps/web/src/Root.test.tsx

Story: US-1101
Feature: F-11
Implements #189

# Morning brief page as the home screen

## Why

US-1101: a member opens mycrm and sees what needs them today, without searching. The data comes from `GET /briefs/today` (#188).

## What changes

- `BriefPage` (new, `apps/web/src/BriefPage.tsx`) renders today's tasks and at-risk deals with the reason; each links to its record.
- `createBriefApi` / `BriefApi` in `apps/web/src/api.ts` call `GET /api/briefs/today`.
- `Root` shows `BriefPage` at `/` instead of the welcome line; `WorkspaceHeader` gets a "Brief" link.
- WSP-33 is modified: the home section is the brief, not "Welcome to Acme".

## Out of scope

- The "new proposals" count: no proposals list or count exists in any spec or in `GET /briefs/today`, so the page shows none rather than a false zero. Add it with the item that stores proposals.
- Email or scheduled delivery, follow-up drafts (US-1103), any API change, per-owner filtering.
