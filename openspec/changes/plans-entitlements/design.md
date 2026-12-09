# Design

- **Limits live only in `entitlements(plan)`** (pure, no I/O). Shape: `{ maxDoAndTellClasses: number | null, allowDoSilently: boolean, weeklyMemoryReview: boolean, auditExport: boolean }` (`null` = unlimited). Free `{1, false, false, false}`; Pro `{null, true, true, false}`; Team `{null, true, true, true}`. People, capture and evidence are unlimited on every plan, so they are not fields.
- `parsePlan(value: unknown): Plan` returns `free` for anything that is not exactly `free`, `pro` or `team`. Callers that read a stored plan pass it through `parsePlan` (fail closed).
- **Operator only.** The command connects with `DATABASE_URL` (the owner role, not `mycrm_app`) and runs `update workspaces set plan = $2 where id = $1 and plan is distinct from $2`. No HTTP route, no web page. Wiring: Forms: None. Navigation: None.
- The command takes `<workspace-uuid> <plan>`. Non-uuid workspace or unknown plan: print usage, exit 1, no query. No row with that id: print "workspace not found", exit 1. Same plan already set: exit 0, nothing written (no audit row). Database failure: exit 1 with a generic message, no change. Exit 0 prints the old and new plan only.
- Audit (ADR-0010): the existing `audit_row_change` trigger on `workspaces` records the update with `changed_columns` containing `plan`. The operator connection sets no actor, so the trigger records `system` with no id (it already allows this for roles other than `mycrm_app`). No new trigger.
- Script `plan:set` in the root `package.json`: `tsx apps/api/src/capabilities/plans/cli.ts`.

## Data model
- `alter table workspaces add column plan text not null default 'free' check (plan in ('free','pro','team'))`. `workspaces` is the tenant table (existing RLS, audit trigger and grants stay; `mycrm_app` keeps select only). Existing rows become `free`. Only `setPlan` writes the column; the migration adds a column comment naming `plans` as its writer.
- The plan is business configuration: no personal data, no new log, no retention beyond the workspace row. No ADR needed.
- The migration takes the next free number when built and is append-only.

## Access
- Read: members of the workspace, through the existing `workspaces_select` policy.
- Write: the operator command only (owner role); `mycrm_app` has no update grant on `workspaces`.
- Filter: `getWorkspacePlan` runs through `withWorkspace`, so it sees only its own workspace row.
- Volume: one row per call.
- Access columns: `plan` decides entitlements; no user can change it (no route, no grant).

## Contracts
`Plan` (`"free" | "pro" | "team"`) and `Entitlements` are exported from `apps/api/src/capabilities/plans/index.ts`; US-1502 imports them only through that index. Nothing in `packages/shared` changes.

## Failure modes
- Reading the plan fails (database): `getWorkspacePlan` throws and callers keep the action refused (fail closed). A stored value outside the list cannot exist (check constraint) but would map to `free`.
- Update fails: exit 1, no change, no audit row (same statement).

## Alternatives
A `plans` table with per-limit rows was not chosen: three fixed plans and no payments need one column and one function.

## ADR impact
Follows ADR-0010 (audit log); no new or changed ADR.
