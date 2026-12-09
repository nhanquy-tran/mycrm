# Tasks

## Shared
- [ ] `packages/shared/src/index.ts`: export `PlanUsageView` (new file `plan-usage.ts`).

## API
- [ ] `plans/usage.ts`: `readPlanUsage` (`usage.test.ts`, `usage.db.test.ts`).
- [ ] `plans/routes.ts`: `planRoutes` with `GET /plan`; export from `plans/index.ts`; mount in `app.ts` and pass deps in `main.ts` (`routes.test.ts`).

## Web
- [ ] `apps/web/src/planApi.ts`: `createPlanApi` (`planApi.test.ts`).
- [ ] `apps/web/src/PlanPage.tsx`; route in `Root.tsx`; "Plan" link in `WorkspaceHeader.tsx` (`PlanPage.test.tsx`, `WorkspaceHeader.test.tsx`).
