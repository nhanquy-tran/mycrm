# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/evidence/routes.test.ts`: EVD-50, EVD-51, EVD-52 with a fake store.
- [ ] 1.2 `apps/api/src/capabilities/evidence/routes.db.test.ts`: EVD-53 against the database.
- [ ] 1.3 `apps/web/src/SourcePopover.test.tsx`: EVD-54, EVD-55, EVD-56, EVD-57.
- [ ] 1.4 `apps/web/src/api.test.ts`: EVD-58 for `createEvidenceApi`.

## 2. API and shared

- [ ] 2.1 `packages/shared/src/index.ts`: `FieldEvidenceView`.
- [ ] 2.2 `apps/api/src/capabilities/evidence/routes.ts` and `index.ts`: `evidenceRoutes(pool, store = pgEvidenceStore(pool))`, importing the store only through the evidence `index.ts` (tests pass a fake store); mount in `apps/api/src/app.ts`.

## 3. Web

- [ ] 3.1 `apps/web/src/api.ts`: `createEvidenceApi`.
- [ ] 3.2 `apps/web/src/SourcePopover.tsx`; use it beside the listed fields in the `ContactsPage.tsx` (`firstName`, `lastName`, `email`, `phone`, `title`) and `CompaniesPage.tsx` (`name`, `domain`) detail views.

## 4. Finish

- [ ] 4.1 Run `npm run check` and fix all failures.
