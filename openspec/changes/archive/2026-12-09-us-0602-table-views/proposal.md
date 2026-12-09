Depends on: #58, #59
Touches: records, packages/db/migrations, apps/api/src/capabilities/records, packages/shared/src/records.ts, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/api.ts

Story: US-0602
Feature: F-06
Implements #62

# Table views with filters and saved views (API and page)

## Why

US-0602 lets a member see records "the way I like". #57 and #58 built the contacts, companies and deals lists, and #59 the pages, but a member can only page through everything newest first. This change adds a filtered table query over those three records and personal saved views (a name plus a set of filters) so a member can come back to the same slice.

## What changes

- A `saved_views` table (owner `records`): one row per member view with entity (`contacts`, `companies` or `deals`), name and a filters object. A view is private to its creator, enforced by row-level security on the actor.
- `GET /records/table/:entity` returns a page of rows for one entity with whitelisted filters (`q`, `companyId`, `stageId`), newest first with a keyset cursor.
- `GET/POST /records/views`, `PATCH/DELETE /records/views/:id` list, create, update and delete the caller's saved views.
- A `ViewsPage` at `/views`: pick an entity, set filters, see the table, save the current filters as a view, apply or delete a saved view.
- Requirement IDs REC-50..REC-54.

## Out of scope

- Kanban (board) view, column choice, sorting and a custom sort order (the order stays newest first).
- Shared or team views; a view belongs to one member.
- Filters on tasks and notes, date-range and amount filters, free-form field filters.
- Changing the #57 and #58 list routes; they stay as they are.
- A cap on views per member.

## Impact

- New: migration `NNNN_saved_views.sql`, `apps/api/src/capabilities/records/views.ts`, `apps/web/src/ViewsPage.tsx` and tests.
- Changed: `packages/shared/src/records.ts` (`SavedViewView`), `Root.tsx` (route), `WorkspaceHeader.tsx` (link), `api.ts` (`createViewsApi`), records `routes.ts`.
- No new dependency or environment variable.
