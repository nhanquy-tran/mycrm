# Tasks

## Database
- [x] Migration adding `workspaces.plan` with the check constraint, default `free` and a column comment naming the workspaces capability (`setPlan`) as writer (`plan.db.test.ts`).

## Workspaces capability
- [x] `apps/api/src/capabilities/workspaces/plan.ts`: `setPlan` (missing / unchanged / changed), exported from `workspaces/index.ts` (`set-plan.db.test.ts`).

## Plans capability
- [x] `apps/api/src/capabilities/plans/`: `entitlements`, `parsePlan`, `getWorkspacePlan`, `index.ts` (`entitlements.test.ts`, `plan.db.test.ts`).
- [x] `cli.ts`: argument checks, its own owner-role pool (with `error` listener, ended in `finally`), `setPlan` through the workspaces index, exit codes; `plan:set` script in `package.json` (`cli.test.ts`, `cli.db.test.ts`).
