# Design: cost meter and monthly cap

## Decisions a builder could get wrong

- **Money is integer micro-dollars** (`bigint`). `pg` returns `bigint` as a string: parse with `Number(...)` on purpose (safe far beyond any real spend) or cast in SQL. Never compare the raw string with a number.
- **Month** is the UTC calendar month: `date_trunc('month', now() at time zone 'utc')::date`, returned as text (`::text`) so the day does not shift with the server's time zone.
- **Gate** (`createBudgetGate({ inWorkspace, defaultCapMicroUsd })`, the #12 budget port): one query in the workspace transaction reads the cap (`ai_budgets`, else the default) and this month's spend (else 0), then:

| Spent / cap | Non-essential task | Essential task |
|---|---|---|
| below 0.8 | declared tier | declared tier |
| 0.8 up to below 1.0 | one tier lower | one tier lower |
| 1.0 and above | denied (`cap_reached`) | `small` |

  One tier lower: large to mid, mid to small, small stays small. The gate throws on a store error, and the router returns `budget_unavailable` without a call (#12).
- **Spend recorder** (`createSpendRecorder({ inWorkspace })`, a #12 call recorder): `start` does nothing; `finish` adds the outcome's cost when it is a number above 0, with one statement: `insert into ai_spend_months (workspace_id, month, spent_micro_usd, calls) values ($1, <month>, $2, 1) on conflict (workspace_id, month) do update set spent_micro_usd = ai_spend_months.spent_micro_usd + excluded.spent_micro_usd, calls = ai_spend_months.calls + 1`. Two concurrent calls both count; no read-then-write in code. A `null` cost (unknown price) adds nothing. A store error throws, and the router discards the output (`record_failed`, #12).
- **Overshoot.** The gate checks before the call and the spend is added after it, so calls already in flight when the cap is crossed still finish. The overshoot is bounded by the in-flight calls of one workspace; this is accepted and stated in the meter as `spent` above `cap`.
- **Default cap.** `AI_DEFAULT_MONTHLY_CAP_USD` parsed as a positive number; unset, empty, zero, negative or not a number means 25 USD. It is read once at startup and logged once.
- **Platform composition.** This change creates `packages/ai/src/platform.ts`: `createPlatformRouter({ inWorkspace, env, fetch })` builds the router (#12) with the platform Anthropic provider (#13, key from `ANTHROPIC_API_KEY`) as the resolver, this gate, and `recorders: [spendRecorder]`, one entry per line. #16 adds its recorder as one line; #32 swaps the resolver line. The API and worker do not call it yet: the first feature that runs a task wires it (no caller exists in this wave).
- **Open question for the owner:** essential tasks keep running at `small` after 100% with no ceiling. A hard stop (for example at 150%) would be one more row in the table above; not built until the owner decides.
- **Routes** (`apps/api/src/capabilities/ai-usage/`), behind the #7 admin role check:
  - `GET /api/ai/usage` → `{ month: "2026-12", spentUsd, capUsd, percent, state }` with `state` `normal`, `step_down` or `stopped` from the table above; dollars as numbers rounded to cents for display.
  - `PUT /api/ai/budget` `{ monthlyCapUsd }`, a number from 1 to 10000 → the `GET` shape; 400 otherwise. Upsert on `workspace_id`.

- **Database access.** `withWorkspace` lives in `apps/api/src/capabilities/workspaces` (#2), which `packages/ai` must not import (a package never depends on an app; the worker needs the same stores; #2's WSP-03 forbids pool access outside the context helpers). Every store function here takes the port `inWorkspace: <T>(workspaceId: string, fn: (client: PoolClient) => Promise<T>, actor?: Actor) => Promise<T>` (the actor type from `@mycrm/shared`, #10); the API passes `(id, fn, actor) => withWorkspace(pool, id, fn, actor)`. No `pool.query` or `pool.connect` in `packages/ai`; tests pass a stub `inWorkspace` or one built on `withWorkspace`.

## Audit

- `ai_budgets` and `ai_spend_months` are workspace tables, so the migration attaches the ADR-0010 trigger `audit_row_change` (#10) to both, with arguments `'workspace_id', 'workspace_id'` for `ai_budgets` and `'month', 'workspace_id'` for `ai_spend_months`. #10's coverage test fails the build without them.
- Actor: the spend recorder passes `{ kind: "person", id: actorUserId }` when the run context (#12) names a user, otherwise `{ kind: "system", id: null }` (jobs). `PUT /api/ai/budget` passes `{ kind: "person", id: session.userId }`. The gate only reads and passes no actor. A write without an actor fails and rolls back (ADR-0010), which the recorder turns into `record_failed`.
- Order: this change depends on #10, so the trigger function and the actor argument of `withWorkspace` exist when it is built.

## Data model

`packages/db/migrations/NNNN_ai_cost.sql` (`NNNN` = the next free number on main at build time; never hard-coded, builds land in dependency order):

```sql
-- owner: cost
create table ai_budgets (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  monthly_cap_micro_usd bigint not null check (monthly_cap_micro_usd between 1000000 and 10000000000),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- owner: cost
create table ai_spend_months (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  spent_micro_usd bigint not null default 0 check (spent_micro_usd >= 0),
  calls integer not null default 0 check (calls >= 0),
  primary key (workspace_id, month)
);
```

- Both tables: `enable` and `force row level security`; select, insert and update policies with `using` and `with check` = `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; `ai_budgets` also has a delete policy.
- Grants to the app role `mycrm_app` from #2: `ai_budgets` select, insert, update, delete; `ai_spend_months` select, insert, update (no delete: spend history is not erased by the app).
- Audit triggers on both tables (Audit above).
- Retention: spend rows are kept for the workspace's life (one small row per month); removed only by the workspace cascade. Existing rows: none.

## Access

- Read: admins through `GET /api/ai/usage`; the gate reads both tables for every task run in the workspace. RLS select policies limit rows to `app.workspace_id`.
- Write: `ai_budgets` by admins through `PUT /api/ai/budget`; `ai_spend_months` only by the spend recorder in the `cost` capability. RLS `with check` blocks another workspace's id.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy, plus `month = <current UTC month>` in the gate and meter queries.
- Volume: one budget row and one spend row per workspace per month; every read is a primary-key lookup.
- Access columns: `workspace_id` comes from the session or the job's workspace, never from a request body; `updated_by` is the session user.

## Contracts

- Paths below are browser paths. nginx and the Vite proxy strip `/api` (#4), so Hono registers them without it.

- Exports from `@mycrm/ai`: `createBudgetGate`, `createSpendRecorder`, `readUsage`, `setMonthlyCap`.
- HTTP: `GET /api/ai/usage`, `PUT /api/ai/budget`; types `AiUsageView` and `AiBudgetInput` in `packages/shared`.
- Relies on the #12 contract that a provider returns its own cost (`null` when unknown) and that the router calls the gate before and the recorders after each call.

## Hot files (merge-friendly)

- `apps/api/src/app.ts`: one optional deps key (`aiUsage?: AiUsageDeps`) and one line `if (deps.aiUsage) app.route("/", aiUsageRoutes(deps.aiUsage));` appended after the last capability mount. Nothing else in the file changes.
- `apps/api/src/main.ts`: one line adding `aiUsage: { inWorkspace: (id, fn, actor) => withWorkspace(pool, id, fn, actor), defaultCapMicroUsd }` to the app deps, with the default cap parsed from `AI_DEFAULT_MONTHLY_CAP_USD` in the same line. Nothing else in the file changes.
- `packages/shared/src/index.ts`: one line `export * from "./ai-usage.js";`; the types live in `packages/shared/src/ai-usage.ts`.
- `packages/ai/src/index.ts`: one line `export * from "./cost/index.js";`.
- `packages/ai/src/platform.ts`: created here (Decisions, Platform composition).

## Failure modes

- Gate query fails: `budget_unavailable`, no provider call (fail closed: no store, no spending).
- Spend upsert or its audit event fails (including a missing actor): `record_failed`, output discarded; the next run's gate query fails too while the store is down, so spending stops.
- `PUT` fails: 503, cap unchanged.
- Default cap misconfigured: falls back to 25 USD, never to "no cap".

## Alternatives

- Sum cost from the egress log (#16) on every gate check: one table less, but a growing aggregate on every call and a dependency between #15 and #16. A per-month counter is one primary-key read.
- Reserve an estimated cost before the call: removes overshoot, but needs a token estimate per task and a release step on failure; not worth it at this size.
- Store dollars as `numeric`: works, but integer micro-dollars keep arithmetic exact in TypeScript.

## ADR impact

- Follows ADR-0007 (meter per workspace; step down at 80%; stop non-essential at 100%).
- New stored data is cost figures only (no personal data); covered by ADR-0007, no new ADR.

## Lead decisions (9 Dec 2026)

- `createPlatformRouter` starts without `ANTHROPIC_API_KEY` (self-hosting with only Ollama or a workspace key). A task with no usable provider fails with the coded error `no_provider`; it never fabricates output.
- Essential tasks above 100% of the cap keep running on the small tier with no ceiling for now; revisit after the build with real costs.
- Stores in `packages/ai` take the injected `inWorkspace` port; `withWorkspace` stays in apps/api.

Deleting a user: `updated_by` becomes null (`on delete set null`); the audit trigger keeps the person id in `audit_events`.
