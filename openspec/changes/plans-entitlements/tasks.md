# Tasks

## Database
- [ ] Migration adding `workspaces.plan` with the check constraint and default `free` (`plan.db.test.ts`).

## Plans capability
- [ ] `apps/api/src/capabilities/plans/`: `entitlements`, `parsePlan`, `getWorkspacePlan`, `setPlan`, `index.ts` (`entitlements.test.ts`, `set-plan.db.test.ts`).
- [ ] `cli.ts` running `setPlan` with argument checks and exit codes; `plan:set` script in `package.json` (`cli.test.ts`).
