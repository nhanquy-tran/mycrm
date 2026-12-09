Depends on: none
Touches: plans, apps/api/src/capabilities/workspaces, packages/db/migrations, package.json

# Plans: free, pro and team per workspace, with one entitlements function (US-1501)

## Why
The owner can start free; Pro and Team limits come later (US-1502). This change stores the plan and puts every limit in one pure function, so enforcement has one source.

## What changes
- New capability `plans`.
- Migration: `workspaces.plan` (`free` default, `pro`, `team`, check constraint).
- `entitlements(plan)` returns the limits; `parsePlan` maps any unknown value to `free`.
- `getWorkspacePlan` reads a workspace's plan (as the workspace). `setPlan` in the `workspaces` capability (owner of the `workspaces` table) writes it; the `plan:set` script in `plans` calls it through the workspaces index (operator only).

## Out of scope
Enforcing limits in `admit`, the memory review or audit export, and showing usage (US-1502); payments and self-service upgrade; any web page or HTTP route.
