# Design

## Decisions

- Classes (`ActionClass`): `read`, `internal_write`, `record_create`, `merge`, `stage_move`, `external_send`, `delete`, `settings`. Levels (`AutonomyLevel`): `suggest`, `do_and_tell`, `do_silently`, `off`. Both are string unions in `packages/shared`, with the defaults table beside them.
- `admit` returns `Admission = { decision: "run" | "propose" | "refuse"; level: AutonomyLevel | null; notify: boolean; reason: string }`. `suggest` gives propose; `do_and_tell` gives run with `notify: true`; `do_silently` gives run; `off` gives refuse.
- One read, one tenant: `admit` runs on the caller's client (inside the caller's workspace transaction) and issues a single statement that returns `current_setting('app.workspace_id', true)`, the person's role from `workspace_members` and the stored level for the class. The tenant, role and level therefore come from the same transaction, the same snapshot and the same tenant setting. If the tenant is unset or differs from `workspaceId`, `admit` returns refuse `workspace_mismatch` before looking at role or level; it never falls back to the defaults because the tenant is missing. `admit` does not set the tenant itself, so it cannot read another workspace on a caller's behalf.
- Role source: `admit` uses only the role it reads from `workspace_members`; it takes no role argument and ignores the session's cached role. Routes keep using the session role for their own 401/403 gate (DEC-06..08); the two agree because both come from `workspace_members`, and where they could differ (a role changed mid-session) `admit` is the stricter, fresher read.
- Order inside `admit`: (0) tenant check above; (1) unknown class gives refuse `unknown_class`; (2) an `agent` or `system` actor gets the workspace level (stored row, else default); (3) a `person` actor is checked by role read from `workspace_members`: viewer may only `read`, member may not `delete` or `settings`, admin may do all; a passing person gets run (levels govern AI and agents, not people), a failing one refuse `role`, a non-member refuse `not_a_member`; (4) the plan cap below applies to every actor, so a person's `external_send` is still propose.
- Plan cap: no plan column exists, so every workspace is on the free plan. `external_send` is capped at `suggest` in three places: the PUT route (400 `exceeds_plan`), a table check constraint (`action_class <> 'external_send' or level in ('suggest', 'off')`), and `admit` (lowers any stored higher level to `suggest`). One constant, so a later billing item can replace it.
- Writes use `insert ... on conflict (workspace_id, action_class) do update set level, updated_by, updated_at`; a retry or two concurrent PUTs leave one row.
- `admit` reads the row on every call (no cache), so a PUT applies to the next admission.
- Fail closed: a database error inside `admit` returns refuse `unavailable`; it never throws and never runs.
- Docs to update: none.

## Access

- Read: admins through `GET /settings/autonomy`; `admit` reads the caller's workspace rows. The RLS select policy limits rows to `app.workspace_id`, and `admit` refuses when that setting is not `workspaceId` (see Decisions), so zero visible rows never means "use the defaults" for the wrong or a missing tenant.
- Write: admins through `PUT /settings/autonomy`; only the `decisions` capability writes the table. Insert, update and delete policies carry the same workspace check.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy and query.
- Volume: at most 8 rows per workspace; reads never pass 1000 rows.
- Access columns: `workspace_id` comes from the session, never the body; `updated_by` is the session user. No column grants access to a user.

## Data model

- `autonomy_settings(workspace_id uuid references workspaces on delete cascade, action_class text check in the 8 classes, level text check in the 4 levels, updated_by uuid references users on delete set null, updated_at timestamptz not null default now(), primary key (workspace_id, action_class))`, preceded by `-- owner: decisions`. Migration `NNNN_autonomy_settings.sql` takes the next free number at build time.
- Tenant column `workspace_id`; ENABLE and FORCE RLS; select, insert, update and delete policies for `mycrm_app`; grants to `mycrm_app`; the #10 audit trigger as `create trigger audit_row_change after insert or update or delete on autonomy_settings for each row execute function public.audit_row_change('action_class', 'workspace_id')` (the key is composite, so the audit `row_id` is the class name, for example `merge`); an isolation-harness fixture in `packages/db/src/isolation.db.test.ts`.
- Retention: rows live as long as the workspace and go with it by cascade. No personal data, no mail text. Existing rows: none; the table starts empty and defaults apply.

## Contracts

- Shared types in `packages/shared`: `ActionClass`, `AutonomyLevel`, `Admission`, `AutonomySettingView = { actionClass; level; source: "default" | "set" }`.
- `GET /settings/autonomy` answers `{ settings: AutonomySettingView[] }` with all 8 classes in fixed order. `PUT /settings/autonomy` takes `{ actionClass, level }` and answers the updated view. Errors: no session 401, member or viewer 403, malformed body or unknown class or level 400 `invalid_request`, `external_send` above `suggest` 400 `exceeds_plan`, database failure 503 `unavailable`. No path ids, so no 404.
- Other capabilities import `admit` only through `decisions/index.ts`. No extension or device API is touched.

## Failure modes

- Database error on GET or PUT: 503, nothing partly written (single statement). On `admit`: refuse `unavailable`.
- Transactions: GET and PUT run in the standard workspace transaction from the workspaces capability (the with-workspace helper in `workspaces/context.ts`) with the session's workspace and the actor `{ kind: "person", id: session user }`, which sets `app.workspace_id`, `app.actor_kind` and `app.actor_id`. Without the actor the audit trigger raises `P0001` for `mycrm_app` and the write rolls back (503), so a PUT can never be stored unaudited.
- Tenant unset or different from `workspaceId` in `admit`: refuse `workspace_mismatch`, never the defaults (DEC-05).
- A body missing `actionClass` or `level`, or with non-strings, is 400. No mail text is involved.
- An audit trigger failure rolls the write back (ADR-0010), so a setting never changes unrecorded.

## Alternatives

- Seed 8 rows per workspace at creation: rejected; needs a backfill and defaults could drift from the ADR. No row meaning default is simpler.
- Store levels as JSON on `workspaces`: rejected; per-row audit and constraints are weaker.

- `admit` sets the tenant itself with `set_config(..., true)`: rejected; it would let any caller read a workspace it did not open, and it would change the caller's transaction under it. Checking the caller's tenant keeps `admit` read-only.

## ADR impact

Follows ADR-0005 (levels, defaults, one admission function, free-plan cap) and ADR-0010 (audit). No new or changed ADR. ADR-0005 also lists token scopes in admission; #191 (US-1202) adds that check inside `admit`, keeping the signature.

## Lead decisions

- Tenant check over self-set tenant: `admit` refuses on a missing or different `app.workspace_id` (reason `workspace_mismatch`) rather than setting it, the fail-closed option of the two the architect offered. Later items (#168, #169, #191) call `admit` inside their own workspace transaction.
