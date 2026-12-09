# Design

- **Read-only, in `plans`.** `readPlanUsage(deps, workspaceId)` gathers four reads and returns `PlanUsageView`: `{ plan, entitlements, usage: { actionClasses: { used, limit, reached }, aiSpend: { month, spentUsd, capUsd, percent, state }, people: { count, limit: null } } }`. Plan and limits come from the #289 functions in the same capability. AI spend comes from the usage reader in `@mycrm/ai` with the app's existing ai-usage deps (the same function `GET /ai/usage` uses; no model SDK is touched). Levels and members are read as the workspace.
- **Action classes used.** `select action_class, level from autonomy_settings`; effective level is the stored level or `DEFAULT_AUTONOMY[class]` (shared). Count classes whose level is `do_and_tell` or `do_silently`. The count is of what is stored, not capped by plan, so it never hides what is on. `plans` reads the table but never writes it and does not import `decisions` (avoids a cycle with #290, which makes `decisions` import `plans`).
- **`reached`** is `limit !== null && used >= limit`. With the current defaults a free workspace already has two classes at `do_and_tell` against a limit of 1, so it shows as reached; the page says so calmly and nothing is blocked (enforcement is out of scope).
- **People.** `select count(*)::int from workspace_members where workspace_id = $1`; shown with "no limit".
- **Routes.** Below member 403 (`requireRole("member")`), no session 401, any read failure 503 `unavailable` with no partial body and no error text. No path params, body or list, so no pagination, 400 or 404.
- **#290 order.** It touches `decisions` and `plans/cli.ts`, which this change neither calls nor edits, so merge order does not matter.

## Wiring
Forms: None (read-only); a failed load shows an alert and a Retry button that reloads.
Navigation: a "Plan" link in the workspace header for members and admins, and the path `/settings/plan` in `Root.tsx`. A viewer who opens the path sees "Only members can see the plan." Styling uses `styles.css` classes (`page`, `table`, `muted`, `banner`, `alert`, `button`); the repo has no design-token file, so no new CSS values are added.

## Data model
None. No migration, no new stored data; nothing is logged.

## Access
- Read: members and admins, through the existing policies on `workspaces`, `autonomy_settings`, `workspace_members` and the AI usage tables, run as `mycrm_app` inside `withWorkspace` / `inWorkspace`.
- Write: none.
- Filter: every query runs as the workspace (RLS) with an explicit `workspace_id` predicate.
- Volume: at most 8 autonomy rows; the other reads are single-row or `count(*)` in SQL.
- Access columns: none changed.

## Contracts
`PlanUsageView` in `packages/shared`; `planRoutes` and `readPlanUsage` exported from `plans/index.ts`; `app.ts` mounts the routes when plan deps are given and `main.ts` passes them. Web `createPlanApi` returns `ok | forbidden | error`.

## Failure modes
Each of the four reads can fail; any failure answers 503 and the page shows the error with Retry. Nothing is shown from a partial answer.

## Alternatives
Letting the page stitch `GET /ai/usage`, `GET /settings/autonomy` and a plan call was not chosen: the page would show a half-loaded plan and the web would need the limit rules.

## ADR impact
None; no write path (ADR-0005) and no model call (ADR-0007).
