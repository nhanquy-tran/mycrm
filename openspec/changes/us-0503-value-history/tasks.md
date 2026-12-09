# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/evidence/history.routes.test.ts`: EVD-30, EVD-31, EVD-32 with a fake pool (status mapping, cursor validation before any query, 503).
- [ ] 1.2 `apps/api/src/capabilities/evidence/history.db.test.ts`: EVD-30 (union of `field_values` and `person_edits`, order, paging), EVD-33 (isolation of both tables, empty) against Postgres as `mycrm_app`.
- [ ] 1.3 `apps/web/src/api.test.ts`: EVD-34. `apps/web/src/ValueHistoryPanel.test.tsx`: EVD-35, EVD-37. `apps/web/src/ContactsPage.test.tsx`: EVD-36.

## 2. API

- [ ] 2.1 `HistoryEntry` (union on `kind`: `ai` and `person`), `HistoryPage` in `packages/shared/src/index.ts`.
- [ ] 2.2 `evidence/routes.ts` (`evidenceRoutes`), export from `evidence/index.ts`, mount in `apps/api/src/app.ts`. One keyset query over `field_values` union all `person_edits`.

## 3. Web

- [ ] 3.1 `createEvidenceApi` in `api.ts`; `ValueHistoryPanel.tsx`; "History" buttons on the contact and company detail fields, with one camelCase-to-column map.

## 4. Finish

- [ ] 4.1 `npm run check`.
