# Tasks

## 1. Tests first
- [x] 1.1 `apps/api/src/capabilities/memory/facts-read.db.test.ts` (real Postgres): MEM-20, MEM-21, MEM-22 (no tenant).
- [x] 1.2 `apps/api/src/capabilities/memory/facts.routes.test.ts`: MEM-21 (invalid asOf), MEM-22 status mapping with a fake store.
- [x] 1.3 `apps/web/src/api.test.ts`: MEM-23.
- [x] 1.4 `apps/web/src/FactsPanel.test.tsx`: MEM-24, MEM-25. `ContactsPage.test.tsx`, `CompaniesPage.test.tsx` and `Root.test.tsx`: MEM-26.

## 2. API and shared
- [x] 2.1 `packages/shared/src/index.ts`: `FactEntry`, `FactsPage`.
- [x] 2.2 `apps/api/src/capabilities/memory/`: `facts-read.ts` (`listFactsPage`), `facts.routes.ts` (`factsRoutes`), export from `index.ts`; mount in `apps/api/src/app.ts`.

## 3. Web
- [x] 3.1 `apps/web/src/api.ts`: `FactsApi`, `createFactsApi`.
- [x] 3.2 `apps/web/src/FactsPanel.tsx`; mount in the contact and company detail views of `ContactsPage.tsx` and `CompaniesPage.tsx`, taking a `facts` prop passed on like `evidence`.
- [x] 3.3 `apps/web/src/Root.tsx`: optional `facts?: FactsApi` prop defaulting to `createFactsApi()`, passed to `ContactsPage` and `CompaniesPage`; update `Root.test.tsx`.

## 4. Finish
- [ ] 4.1 Run `npm run check` and fix all failures.
