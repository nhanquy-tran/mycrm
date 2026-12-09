# Tasks

## Decisions capability
- [ ] `admit.ts`: read `plan` in the same query, `maxLevelFor`, cap stored levels (`admit.test.ts`).
- [ ] `routes.ts`: `plan_limit` 403 for `do_silently` above the plan, 503 when the plan is unreadable (`routes.test.ts`).
- [ ] `lowerStoredLevels`, exported from `index.ts` (`plan-cap.db.test.ts`).

## Workspaces and plans
- [ ] `workspaces/plan.ts`: `setPlan` accepts a pool or a client (`set-plan.db.test.ts`).
- [ ] `plans/cli.ts`: one transaction around `setPlan` and `lowerStoredLevels` (`cli.db.test.ts`).
