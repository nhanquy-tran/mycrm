## 0. Gate
- [ ] Check that `apps/api/src/capabilities/connections/routes.ts` serves `/connections/google/impact` and that DELETE reads `confirm=true` before starting; if not, #101 is not merged: stop and report, do not add the routes

## 1. API client
- [ ] `ConnectionsApi` and `createConnectionsApi` in `apps/web/src/api.ts` (list, impact, disconnect; status mapping)

## 2. Page
- [ ] `ConnectionsPage`: list, empty state, connect, result banner, impact dialog, confirm, errors
- [ ] Dialog and banner styles in `styles.css`

## 3. Wiring
- [ ] `/settings/connections` in `Root`, link in `WorkspaceHeader`

## Tests
- [ ] `apps/web/src/ConnectionsPage.test.tsx`, `apps/web/src/api.test.ts`, `apps/web/src/Root.test.tsx`, `apps/web/src/WorkspaceHeader.test.tsx` (titles are the scenario titles)
