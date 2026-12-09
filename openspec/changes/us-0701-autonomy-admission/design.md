# Design

## Decisions

- Classes (`ActionClass`): `read`, `internal_write`, `record_create`, `merge`, `stage_move`, `external_send`, `delete`, `settings`. Levels (`AutonomyLevel`): `suggest`, `do_and_tell`, `do_silently`, `off`. Both are string unions in `packages/shared`, with the defaults table beside them.
- `admit` returns `Admission = { decision: "run" | "propose" | "refuse"; level: AutonomyLevel | null; notify: boolean; reason: string }`. `suggest` gives propose; `do_and_tell` gives run with `notify: true`; `do_silently` gives run; `off` gives refuse.
- Order inside `admit`: (1) unknown class gives refuse `unknown_class`; (2) an `agent` or `system` actor gets the workspace level (stored row, else default); (3) a `person` actor is checked by role read from `workspace_members`: viewer may only `read`, member may not `delete` or `settings`, admin may do all; a passing person gets run (levels govern AI and agents, not people), a failing one refuse `role`, a non-member refuse `not_a_member`; (4) the plan cap below applies to every actor, so a person's `external_send` is still propose.
- Plan cap: no plan column exists, so every workspace is on the free plan. `external_send` is capped at `suggest` in three places: the PUT route (400 `exceeds_plan`), a table check constraint (`action_class <> 'external_send' or level in ('suggest', 'off')`), and `admit` (lowers any stored higher level to `suggest`). One constant, so a later billing item can replace it.
- Writes use `insert ... on conflict (workspace_id, action_class) do update set level, updated_by, updated_at`; a retry or two concurrent PUTs leave one row.
- `admit` reads the row on every call (no cache), so a PUT applies to the next admission.
- Fail closed: a database error inside `admit` returns refuse `unavailable`; it never throws and never runs.
- Docs to update: none.

## Access

- Read: admins through `GET /settings/autonomy`; `admit` reads the caller's workspace rows. The RLS select policy limits rows to `app.workspace_id`.
- Write: admins through `PUT /settings/autonomy`; only the `decisions` capability writes the table. Insert, update and delete policies carry the same workspace check.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy and query.
- Volume: at most 8 rows per workspace; reads never pass 1000 rows.
- Access columns: `workspace_id` comes from the session, never the body; `updated_by` is the session user. No column grants access to a user.

## Data model

- `autonomy_settings(workspace_id uuid references workspaces on delete cascade, action_class text check in the 8 classes, level text check in the 4 levels, updated_by uuid references users on delete set null, updated_at timestamptz not null default now(), primary key (workspace_id, action_class))`, preceded by `-- owner: decisions`. Migration `NNNN_autonomy_settings.sql` takes the next free number at build time.
- Tenant column `workspace_id`; ENABLE and FORCE RLS; select, insert, update and delete policies for `mycrm_app`; grants to `mycrm_app`; the #10 audit trigger; an isolation-harness fixture in `packages/db/src/isolation.db.test.ts`.
- Retention: rows live as long as the workspace and go with it by cascade. No personal data, no mail text. Existing rows: none; the table starts empty and defaults apply.

## Contracts

- Shared types in `packages/shared`: `ActionClass`, `AutonomyLevel`, `Admission`, `AutonomySettingView = { actionClass; level; source: "default" | "set" }`.
- `GET /settings/autonomy` answers `{ settings: AutonomySettingView[] }` with all 8 classes in fixed order. `PUT /settings/autonomy` takes `{ actionClass, level }` and answers the updated view. Errors: no session 401, member or viewer 403, malformed body or unknown class or level 400 `invalid_request`, `external_send` above `suggest` 400 `exceeds_plan`, database failure 503 `unavailable`. No path ids, so no 404.
- Other capabilities import `admit` only through `decisions/index.ts`. No extension or device API is touched.

## Failure modes

- Database error on GET or PUT: 503, nothing partly written (single statement). On `admit`: refuse `unavailable`.
- A body missing `actionClass` or `level`, or with non-strings, is 400. No mail text is involved.
- An audit trigger failure rolls the write back (ADR-0010), so a setting never changes unrecorded.

## Alternatives

- Seed 8 rows per workspace at creation: rejected; needs a backfill and defaults could drift from the ADR. No row meaning default is simpler.
- Store levels as JSON on `workspaces`: rejected; per-row audit and constraints are weaker.

## ADR impact

Follows ADR-0005 (levels, defaults, one admission function, free-plan cap) and ADR-0010 (audit). No new or changed ADR.
