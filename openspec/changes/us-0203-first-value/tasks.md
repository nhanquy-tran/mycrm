# Tasks

Start after #77 (`BackfillPanel`, `onboarding_backfills`, `activeConnection`) and #58 (deals tables) are merged; adapt to the names they actually build.

## 1. Tests first (titles start with the requirement ID)
- [ ] 1.1 `apps/api/src/capabilities/records/firstValue.db.test.ts`: ONB-30, ONB-31, ONB-34, ONB-35.
- [ ] 1.2 `apps/api/src/capabilities/onboarding/firstValue.test.ts`: ONB-32, ONB-33, ONB-39 (through `createApp`).
- [ ] 1.3 `apps/web/src/FirstValuePanel.test.tsx`: ONB-36, ONB-37, ONB-38.

## 2. Shared
- [ ] 2.1 `packages/shared/src/index.ts`: export the three view types.

## 3. Records
- [ ] 3.1 `listFirstValue` (one SQL per list), exported from `index.ts`.

## 4. Onboarding
- [ ] 4.1 `firstValueRoutes` with the time fields; mount in `apps/api/src/app.ts`, pass deps in `main.ts`.

## 5. Web
- [ ] 5.1 `api.ts` `firstValue()`; `FirstValuePanel`; render in `ConnectionsPage`.
