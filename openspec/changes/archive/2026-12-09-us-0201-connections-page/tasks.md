## 0. Gate
- [x] Check that `apps/api/src/capabilities/connections/routes.ts` serves `/connections/google/impact` and that DELETE reads `confirm=true` before starting; if not, #101 is not merged: stop and report, do not add the routes

## 1. API client
- [x] `ConnectionsApi` and `createConnectionsApi` in `apps/web/src/api.ts` (list, impact, disconnect; status mapping)

## 2. Page
- [x] `ConnectionsPage`: list, empty state, connect, result banner, impact dialog, confirm, errors
- [x] Dialog and banner styles in `styles.css`

## 3. Wiring
- [x] `/settings/connections` in `Root`, link in `WorkspaceHeader`

## Tests
- [x] `apps/web/src/ConnectionsPage.test.tsx`, `apps/web/src/api.test.ts`, `apps/web/src/Root.test.tsx`, `apps/web/src/WorkspaceHeader.test.tsx` (titles are the scenario titles)
