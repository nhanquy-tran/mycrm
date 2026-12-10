# Tasks

## Decisions capability
- [x] `admit.ts`: read `plan` in the same query, `maxLevelFor`, cap stored levels (`admit.test.ts`).
- [x] `routes.ts`: `plan_limit` 403 for `do_silently` above the plan, 503 when the plan is unreadable (`routes.test.ts`).
- [x] `lowerStoredLevels`, exported from `index.ts` (`plan-cap.db.test.ts`).

## Workspaces and plans
- [x] `workspaces/plan.ts`: `setPlan` accepts a pool or a client (`set-plan.db.test.ts`).
- [x] `plans/cli.ts`: one transaction around `setPlan` and `lowerStoredLevels` (`cli.db.test.ts`).
