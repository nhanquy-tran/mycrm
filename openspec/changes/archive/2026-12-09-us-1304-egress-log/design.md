# Design: egress log

## Decisions a builder could get wrong

- **Two steps, one row.** `start` inserts with `outcome = 'started'` inside the workspace transaction (#2) and commits before the provider is called. `finish` updates the same row by `call_id` where `outcome = 'started'`. A crash between the two leaves a `started` row: the log then shows data may have left, which is the safe reading.
- **No content, by construction.** The recorder receives only the #12 call start and outcome records, which carry no prompt, input or output. The table has no free-text column a caller fills from data: `task`, `provider`, `endpoint_host`, `model` come from code and configuration; `purpose` comes from the task declaration (code); `error_code` is one of the router's fixed codes. Provider error messages are never stored.
- **Data classes** are the task's declared list (#12 data-class type), stored as `text[]` and checked against the fixed list in SQL so a typo cannot slip in.
- **Actor.** `actor_user_id` is the signed-in user when a person triggered the run (from the run context), otherwise null with `actor_kind = 'system'` (jobs). An internal uuid, not an email.
- **Pagination.** Keyset on `(started_at, id)` descending; `limit` 1 to 100, default 50; the `before` cursor is the last row's `id` only, and the next page is `where (started_at, id) < (select started_at, id from ai_egress_log where id = $before)`. Never round-trip `started_at` through a JS `Date`: it has millisecond precision and `timestamptz` has microseconds, so a timestamp cursor would repeat or skip rows. A cursor id from another workspace finds no row under RLS and returns an empty page. No `offset`, and no read ever returns more than 100 rows.
- **Update rights.** Column-level grant so the app role can update only `outcome`, `error_code`, `finished_at`, the token columns and `cost_micro_usd`; no delete grant. History cannot be rewritten through the app.
- **Retention.** Rows older than 13 months may be deleted by a purge job run as the table owner (follow-up item). Until then rows are kept. Workspace deletion cascades.
- **Recorder** `createEgressRecorder({ inWorkspace })`; `start` runs in its own `inWorkspace` call, so the row is committed before the provider is called. Added to `packages/ai/src/platform.ts` (#15) as one line in `recorders`.
- **Route** (`apps/api/src/capabilities/ai-egress/`), behind the #7 admin role check: `GET /api/ai/egress?from&to&task&limit&before` → `{ rows: AiEgressRowView[], next: string | null }`.

- **Database access.** `withWorkspace` lives in `apps/api/src/capabilities/workspaces` (#2), which `packages/ai` must not import (a package never depends on an app; the worker needs the same stores; #2's WSP-03 forbids pool access outside the context helpers). Every store function here takes the port `inWorkspace: <T>(workspaceId: string, fn: (client: PoolClient) => Promise<T>, actor?: Actor) => Promise<T>` (the actor type from `@mycrm/shared`, #10); the API passes `(id, fn, actor) => withWorkspace(pool, id, fn, actor)`. No `pool.query` or `pool.connect` in `packages/ai`; tests pass a stub `inWorkspace` or one built on `withWorkspace`.

## Audit

- `ai_egress_log` is a workspace table, so the migration attaches the ADR-0010 trigger `audit_row_change('id', 'workspace_id')` (#10). #10's coverage test fails the build without it. The trigger records column names only, so the audit log holds no more than the egress row does.
- Actor: `start` and `finish` pass `{ kind: "person", id: <the run's user id> }` when the run context (#12) names a user, otherwise `{ kind: "system", id: null }` (jobs), the same choice as the row's `actor_kind` and `actor_user_id`. The list route only reads and passes no actor. A write without an actor fails and rolls back (ADR-0010): on `start` the provider is never called, on `finish` the output is discarded (`record_failed`).
- Order: this change depends on #10, so the trigger function and the actor argument of `withWorkspace` exist when it is built.

## Data model

`packages/db/migrations/NNNN_ai_egress_log.sql` (`NNNN` = the next free number on main at build time; never hard-coded, builds land in dependency order):

```sql
-- owner: egress
create table ai_egress_log (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  call_id uuid not null unique,
  task text not null,
  purpose text not null,
  autonomy_class text not null,
  data_classes text[] not null check (cardinality(data_classes) > 0 and data_classes <@ array['mail_metadata','mail_body','calendar_event','contact','crm_record','note','transcript','workspace_settings']),
  provider text not null,
  endpoint_host text not null,
  model text not null,
  tier_requested text not null check (tier_requested in ('small','mid','large')),
  tier_used text not null check (tier_used in ('small','mid','large')),
  actor_kind text not null check (actor_kind in ('person','system')),
  actor_user_id uuid references users(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  outcome text not null default 'started' check (outcome in ('started','ok','provider_error','invalid_output','record_failed')),
  error_code text,
  input_tokens integer, output_tokens integer, cache_read_tokens integer, cache_write_tokens integer,
  cost_micro_usd bigint
);
create index ai_egress_log_ws_time on ai_egress_log (workspace_id, started_at desc, id desc);
```

- `enable` and `force row level security`; select, insert and update policies with `using` and `with check` = `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`. No delete policy.
- Grants to the app role `mycrm_app` from #2: `select, insert`, and `update (outcome, error_code, finished_at, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_micro_usd)`.
- Audit trigger as in Audit above. A future purge job deletes as the table owner, so its deletes are audited as `system`.
- Retention: 13 months (purge job later); existing rows: none.

## Access

- Read: admins through `GET /api/ai/egress`; RLS select policy limits rows to `app.workspace_id`.
- Write: only the egress recorder in the `egress` capability, during `ai.run`; inserts and outcome-column updates only; no deletes.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy; the route adds `started_at` range, optional `task`, and the keyset cursor.
- Volume: a busy workspace can pass 1000 rows a day; every read is limited to 100 rows on the `(workspace_id, started_at, id)` index; no aggregate in this change.
- Access columns: `workspace_id` and `actor_user_id` come from the run context, never from request bodies, and are not in the update grant.

## Contracts

- Paths below are browser paths. nginx and the Vite proxy strip `/api` (#4), so Hono registers them without it.

- Exports from `@mycrm/ai`: `createEgressRecorder`, `listEgress`.
- HTTP: `GET /api/ai/egress`; type `AiEgressRowView` in `packages/shared` (all columns except `workspace_id`, camelCase).
- Uses the #12 recorder contract; the router already refuses to call a provider when `start` fails.

## Hot files (merge-friendly)

- `apps/api/src/app.ts`: one optional deps key (`aiEgress?: AiEgressDeps`) and one line `if (deps.aiEgress) app.route("/", aiEgressRoutes(deps.aiEgress));` appended after the last capability mount. Nothing else in the file changes.
- `apps/api/src/main.ts`: one line adding `aiEgress: { inWorkspace: (id, fn, actor) => withWorkspace(pool, id, fn, actor) }` to the app deps. Nothing else in the file changes.
- `packages/shared/src/index.ts`: one line `export * from "./ai-egress.js";`; the types live in `packages/shared/src/ai-egress.ts`.
- `packages/ai/src/index.ts`: one line `export * from "./egress/index.js";`.
- `packages/ai/src/platform.ts`: one line `createEgressRecorder({ inWorkspace }),` added to the `recorders` list created by #15.

## Failure modes

- Insert or its audit event fails (including a missing actor): `record_failed`, provider never called (no unlogged egress).
- Update fails: `record_failed`, output discarded; the row stays `started`.
- List query fails: 503.
- Clock skew between API and database: `started_at` uses the database `now()`, so ordering is consistent per database.

## Alternatives

- One insert after the call: simpler, but a crash or a failed insert after the call leaves data sent with no row. Insert-before is the fail-closed choice.
- Store a hash of the prompt for later matching: tempting for debugging, but even a hash of short text can be guessed; the log answers "what kind of data went where", which needs no content.
- Append two rows (start and finish) instead of an update: fully append-only, but every read must pair rows; a column-limited update keeps one row per call.

## ADR impact

- Follows ADR-0007 (egress row per call) and CLAUDE.md rule 7.
- New stored data: per-call metadata with an internal user id and no content, kept 13 months. Covered by ADR-0007; the retention period should be added to ADR-0007 by the owner when this lands (named here, not edited in a spec PR).
