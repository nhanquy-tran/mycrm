Depends on: #289, #290
Touches: plans, apps/api/src/capabilities/plans/index.ts, apps/api/src/app.ts, apps/api/src/main.ts, packages/shared/src/index.ts, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx

# Plan and usage page: what the plan includes and what is used (US-1502)

## Why
US-1501 (#289) stores the plan and its limits. A member cannot yet see what the plan includes or what the workspace has used.

## What changes
- `GET /plan` (member and admin) returns the plan, its `entitlements`, and usage: action classes at `do_and_tell` or above against the plan's limit, AI spend this month against the cap, and the people count (no limit). Built by `readPlanUsage` in `plans`.
- Web page `PlanPage` at `/settings/plan`, with a nav link, shows this in plain words. A reached limit is a calm notice with no upgrade button that tells the reader to contact the workspace owner.
- `PlanUsageView` goes in `packages/shared`.

## Out of scope
Enforcing any limit (the autonomy cap is #290; the do_and_tell class limit, weekly review and audit export are not enforced here); payments, upgrade or checkout; changing the plan; usage history.
