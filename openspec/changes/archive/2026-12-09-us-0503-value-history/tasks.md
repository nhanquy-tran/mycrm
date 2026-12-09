# Tasks

## 1. Tests first (titles start with the requirement ID)

- [x] 1.1 `apps/api/src/capabilities/evidence/history.routes.test.ts`: EVD-30, EVD-31, EVD-32 with a fake pool (status mapping, cursor validation before any query, 503).
- [x] 1.2 `apps/api/src/capabilities/evidence/history.db.test.ts`: EVD-30 (union of `field_values` and `person_edits`, order, paging, `no-store` header; person entries by direct inserts into `person_edits`, no writer added), EVD-38 (property-name key), EVD-33 (isolation of both tables, empty) against Postgres as `mycrm_app`.
- [x] 1.3 `apps/web/src/api.test.ts`: EVD-34. `apps/web/src/ValueHistoryPanel.test.tsx`: EVD-35, EVD-37. `apps/web/src/ContactsPage.test.tsx`: EVD-36.

## 2. API

- [x] 2.1 `HistoryEntry` (union on `kind`: `ai` and `person`), `HistoryPage` in `packages/shared/src/index.ts`.
- [x] 2.2 Add the history route to the existing `evidenceRoutes` in `evidence/routes.ts` (created and mounted by #68; no new file, no `app.ts` edit). One keyset query over `field_values` union all `person_edits`.

## 3. Web

- [x] 3.1 Add `history` to #68's `createEvidenceApi` in `api.ts`; `ValueHistoryPanel.tsx`; a "History" button next to each "Why?" button (contact `firstName`, `lastName`, `email`, `phone`, `title`; company `name`, `domain`).

## 4. Finish

- [ ] 4.1 `npm run check`.
