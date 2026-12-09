Depends on: #5, #57
Touches: records, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/api.ts, apps/web/src/api.test.ts, apps/web/src/Root.test.tsx, apps/web/src/ContactsPage.tsx, apps/web/src/ContactsPage.test.tsx, apps/web/src/CompaniesPage.tsx, apps/web/src/CompaniesPage.test.tsx
Story: US-0601
Feature: F-06
Implements #59

# Contacts and companies pages: list, detail, create and edit

## Why

US-0601 gives a member the CRM basics. #57 built the contacts and companies tables and their CRUD API, but there is still no way to use them from the web: a member cannot list their contacts and companies, open one, or create and edit one. This change adds those pages inside the web shell of #5.

## What changes

- Two pages inside the shell: `ContactsPage` at `/contacts` and `CompaniesPage` at `/companies`. Each handles four views by path: a list, a detail at `/:id`, a create form at `/new`, and an edit form at `/:id/edit`.
- A `createRecordsApi` client with typed calls to the #57 endpoints (`GET/POST /records/contacts`, `GET/PATCH /records/contacts/:id`, and the same for companies), returning `ContactView` and `CompanyView` from `@mycrm/shared`. Lists page with the `next` cursor under a "Load more" button.
- List rows show the fields a member scans for (contact: full name, email, company; company: name, domain); the detail shows every field. Create and edit share one form per page; create navigates to the new row's detail, edit returns to it.
- "Contacts" and "Companies" header links for every signed-in role; create and edit controls are hidden for viewers, and the API role check (REC-07) remains the enforcement.

## Out of scope

- Deals, tasks and notes (later US-0601 items); delete (the API has it, the pages do not expose it yet).
- Views, filters and saved views (US-0602); the timeline (US-0603).
- Any API or database change: the routes, tables and shared types come from #57.

## Impact

- New: `apps/web/src/ContactsPage.tsx`, `CompaniesPage.tsx` and their tests.
- Changed: `apps/web/src/Root.tsx` (routes), `apps/web/src/WorkspaceHeader.tsx` (links), `apps/web/src/api.ts` (`createRecordsApi`), `apps/web/src/api.test.ts` and `apps/web/src/Root.test.tsx`.
- No new dependency, no new environment variable, no shared-type change.
