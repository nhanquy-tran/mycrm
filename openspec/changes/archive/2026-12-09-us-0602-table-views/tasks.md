Tests: `apps/api/src/capabilities/records/views.db.test.ts` (REC-50, REC-52 concurrency and the actor-scoped list as M), `apps/api/src/capabilities/records/views.test.ts` (REC-51 to REC-53), `apps/web/src/ViewsPage.test.tsx` (REC-54).

## 1. Database and shared types
- [x] 1.1 Migration `NNNN_saved_views.sql` (next free number): table, unique index, forced RLS on workspace and actor, grants, audit trigger, harness fixture
- [x] 1.2 `SavedViewView` in `packages/shared/src/records.ts`

## 2. API (`apps/api/src/capabilities/records`)
- [x] 2.1 `parseTableFilters` in `views.ts`; reuse the #57 keyset helpers
- [x] 2.2 `GET /records/table/:entity`
- [x] 2.3 `GET/POST /records/views`, `PATCH/DELETE /records/views/:id`, every handler (reads too) in `withWorkspace` with actor `{ kind: "person", id: session.userId }`; mount in `routes.ts`

## 3. Web
- [x] 3.1 `createViewsApi` in `api.ts` (table, views and #58 pipeline stages; ok/error results, never throws)
- [x] 3.2 `ViewsPage`, route in `Root.tsx`, "Views" link in `WorkspaceHeader.tsx`
