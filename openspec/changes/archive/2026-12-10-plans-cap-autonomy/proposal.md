Depends on: #289
Touches: decisions, plans, apps/api/src/capabilities/decisions/admit.ts, apps/api/src/capabilities/decisions/routes.ts, apps/api/src/capabilities/decisions/index.ts, apps/api/src/capabilities/workspaces/plan.ts, apps/api/src/capabilities/plans/cli.ts

# Autonomy levels are capped by the workspace plan (US-1502)

## Why
US-1501 stores the plan and defines `entitlements`. Nothing yet stops a free workspace from setting `do_silently`, or keeps a downgraded workspace from running with more autonomy than it pays for.

## What changes
- `PUT /settings/autonomy` answers 403 `plan_limit` for a level the plan does not allow and writes nothing.
- `admit` reads the plan in the same statement as the level and treats a stored level above the plan as the plan's highest level (`maxLevelFor`).
- The `plan:set` operator command, on a downgrade, lowers stored levels with `lowerStoredLevels` (owned by `decisions`) in the same transaction as `setPlan`; the existing audit trigger writes one row per lowered level.
- `setPlan` accepts a transaction client as well as a pool.

## Out of scope
Limiting how many classes may be at `do_and_tell` (`maxDoAndTellClasses`: the ADR-0005 defaults already put two classes there, so the rule needs an owner decision first); the weekly memory review and audit export limits; showing usage; web changes (the web client keeps mapping 403 to `forbidden`); the existing `exceeds_plan` rule for `external_send`.
