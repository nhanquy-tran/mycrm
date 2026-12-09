# Design

- **Cap per plan.** `maxLevelFor(entitlements)` (pure, in `decisions`) returns `do_silently` when `allowDoSilently`, else `do_and_tell`. Every plan allows `off`, `suggest` and `do_and_tell`. Order: `off < suggest < do_and_tell < do_silently`. Limits are read only from `entitlements` (imported through the `plans` index); the plan value goes through `parsePlan`, so null or unknown means `free`.
- **PUT.** Order of checks: role 403, bad body 400 `invalid_request`, `external_send` above suggest 400 `exceeds_plan` (unchanged), then `plan_limit`. Only `do_silently` needs the plan, so only it reads `getWorkspacePlan`; the other levels are lowering or within every plan and never read it. Above the cap: 403 `{ error: "plan_limit" }`, nothing written. Plan unreadable for `do_silently`: 503 `unavailable`, nothing written. A concurrent downgrade can let a `do_silently` row land after the cap; `admit` caps it on read, so it never takes effect, and the next downgrade lowers it.
- **admit.** The existing query adds `(select plan from workspaces where id = $1) as plan`, so level and plan come from one statement. The cap applies only to a stored level, after the existing `capLevel`; defaults are not stored levels (`read` default `do_silently` stays on free). It applies to agents, agent tokens and `external_send` for a person alike. A failing query still answers refuse `unavailable`.
- **Downgrade.** `lowerStoredLevels(client, workspaceId, plan)` in `decisions` (the table owner) runs `update autonomy_settings set level = 'do_and_tell', updated_by = null, updated_at = now() where workspace_id = $1 and level = 'do_silently'` when the plan's cap is below `do_silently`, and returns the count; otherwise it does nothing. `plans/cli.ts` runs `begin`, `setPlan(client, ...)`, `lowerStoredLevels` only when `setPlan` reported `changed`, then `commit`; any error: `rollback`, exit 1, generic message. `cli.ts` is a leaf script, so `plans` calling `decisions` while `decisions` imports the `plans` index is not an import cycle. `setPlan`'s first parameter becomes `Pick<pg.Pool, "query">` (a pool and a client both fit); `workspaces` still does not import `plans`.
- **Audit (ADR-0010).** The existing trigger on `autonomy_settings` records each lowered row as a `system` update (the operator connection sets no actor), `row_id` the action class: one row per change.
- **Hosting gate.** As in #289, forced RLS means the operator role needs superuser or bypassrls; otherwise the plan update matches 0 rows, the command reports "workspace not found" and nothing is lowered.
- Wiring: Forms: None. Navigation: None.

## Data model
None. No migration; `autonomy_settings` keeps its columns, RLS and audit trigger. Only `decisions` writes it (the lowering function lives there).

## Access
- Read: members through `autonomy_settings_select` and `workspaces_select`.
- Write: admins through `PUT` as `mycrm_app`; the operator command through `lowerStoredLevels` as the owner role.
- Filter: every query is by `workspace_id` (RLS plus explicit predicate).
- Volume: at most 8 rows per workspace.
- Access columns: `workspaces.plan` (no user can change it) and `autonomy_settings.level` (admins, within the plan).

## Contracts
`PUT /settings/autonomy` gains 403 `{ error: "plan_limit" }`. `lowerStoredLevels` is exported from `decisions/index.ts` and called only by `plans/cli.ts`. Nothing in `packages/shared` changes.

## Failure modes
Plan read fails in PUT: 503. Plan read fails in `admit`: refuse `unavailable`. Lowering or `setPlan` fails: rollback, exit 1, plan and levels unchanged.

## Alternatives
A database trigger capping levels by plan was not chosen: two tables owned by two capabilities, and `admit` has to cap on read anyway.

## ADR impact
Follows ADR-0005 (one admission function) and ADR-0010 (audit); no new or changed ADR.
