## Context

First tables of the product. Postgres 17, plain SQL migrations (ADR-0001), node-postgres pool from `@mycrm/db`. The pool logs in with `DATABASE_URL`, which in Compose and CI is the database owner (a superuser). Superusers and table owners bypass RLS, so isolation only holds if every request query runs as a different role.

## Decisions

- **Role:** the migration creates `mycrm_app` (`nologin`, no `bypassrls`) if it does not exist, and grants it to `current_user` so the pool's login can switch to it. Every request transaction starts with `set local role mycrm_app`. RLS is also `force`d so the owner is covered when it is not a superuser.
- **Context:** `withWorkspace(pool, workspaceId, fn)`: rejects a workspaceId that is not a uuid before taking a connection; then `connect`, `begin`, `set local role mycrm_app`, `select set_config('app.workspace_id', $1, true)`, `fn(client)`, `commit`; on any error `rollback` and rethrow; `release` in `finally` (also after a failed rollback). `withAppRole(pool, fn)` is the same without `set_config`: used by #3 and #4 to call security-definer functions before a workspace is known, and it sees no tenant rows.
- **Policies** use `nullif(current_setting('app.workspace_id', true), '')::uuid` so an unset or empty setting gives no rows instead of a cast error.
- **Comments the gates read**, in this order right before each `create table`: the waiver (where needed), then `-- owner: workspaces` on the line directly before `create table`.
- Tests run against `DATABASE_URL` (CI migrates before `npm run check:ci`). They seed rows as the pool's login (owner) with fresh random ids, act through `withWorkspace`/`withAppRole`, and delete their rows in afterAll. The suite is skipped only when `DATABASE_URL` is unset and `CI` is unset; in CI a missing `DATABASE_URL` fails it.

## Data model

Migration `packages/db/migrations/0002_workspaces.sql` (new file; `0001` is not edited). All tables owned by capability `workspaces`.

| Table | Columns | Tenant | RLS policies (role `mycrm_app`) |
|---|---|---|---|
| `workspaces` | `id uuid pk default gen_random_uuid()`, `name text not null check (char_length(name) between 1 and 100)`, `created_at timestamptz not null default now()` | waived: `-- factory: no-tenant the tenant table itself; its id is the tenant` | select: `id = <ctx>` |
| `users` | `id uuid pk default gen_random_uuid()`, `email text not null`, `display_name text`, `created_at timestamptz not null default now()` | waived: `-- factory: no-tenant a user can belong to several workspaces; visibility goes through workspace_members` | select: `exists (select 1 from public.workspace_members m where m.user_id = users.id and m.workspace_id = <ctx>)` |
| `workspace_members` | `workspace_id uuid not null references workspaces(id) on delete cascade`, `user_id uuid not null references users(id) on delete cascade`, `role text not null check (role in ('admin','member','viewer'))`, `created_at timestamptz not null default now()`, `primary key (workspace_id, user_id)` | `workspace_id` | select: `workspace_id = <ctx>` |

`<ctx>` is `nullif(current_setting('app.workspace_id', true), '')::uuid`. Create `workspace_members` before the `users` policy that reads it. Each table: `enable` and `force row level security`.

Grants: `usage` on schema `public` and `select` on the three tables to `mycrm_app`. No insert, update or delete grants: rows are created only by the security-definer sign-in function in #3; membership changes come with US-0102.

Existing rows: none (new tables). Retention: workspaces, users and memberships live until a workspace or account deletion feature exists (later story); deleting a workspace cascades to its memberships, deleting a user cascades to their memberships. No delete path ships here.

## Access

- Read: `mycrm_app` reads a workspace, its members and their users only when `app.workspace_id` is that workspace (policies above).
- Write: nobody through the app role in this change (no grants); the migration owner writes in tests and in #3's definer function.
- Filter: RLS policies on `app.workspace_id`, set transaction-locally by `withWorkspace`; no query-level filter is relied on.
- Volume: no list reads in this change; members per workspace are small (tens).
- Access columns: `workspace_members.workspace_id`, `workspace_members.role`, `workspaces.id`; `mycrm_app` has no update grant on any of them, so a user cannot change their own role or workspace.

## Contracts

- `apps/api/src/capabilities/workspaces/index.ts` exports `withWorkspace` and `withAppRole` and the `WorkspaceRole` type (`'admin' | 'member' | 'viewer'`). Other capabilities import only from this index.
- No HTTP route and no shared-package change.

## Failure modes

- Database unreachable or `connect` fails: the error propagates; no callback runs, no data returned.
- Error inside the callback or at commit: rollback, connection released, error rethrown.
- Rollback itself fails: connection still released (in `finally`) and the original error rethrown.
- Invalid workspace id: rejected before any query (no cast error inside a policy).
- Context unset or empty: policies evaluate to no rows (fail closed).
- Session-level leak: avoided because both the role and the setting are transaction-local (`set local`, `set_config(..., true)`).

## Alternatives

- **Separate login role (`mycrm_app` with a password, second connection string):** the cleanest "connect as non-owner", but adds a secret, Compose and CI changes and a second pool. Not chosen now; `set local role` gives the same RLS evaluation. Revisit when hosting is chosen.
- **`workspace_id` on `users` (one workspace per user):** simpler policies, but the story needs users in several workspaces.
- **Filter by `workspace_id` in queries only:** a forgotten filter leaks data; rejected by US-0103 and CLAUDE.md rule 2.

## ADR impact

Follows ADR-0001 (Postgres, numbered migrations, our own RLS) and ADR-0008 (requirement IDs in test names). No new or changed ADR.

## Risks

- The pool's login is a superuser: `set local role` is the only thing between a query and every row. A query sent straight to the pool, or SQL that runs `reset role`, bypasses RLS. Guarded by the WSP-03 checks (every helper query runs as `mycrm_app`; no API file uses `pool.query` or `pool.connect` outside `context.ts`) and by parameterised SQL only. A non-superuser login role is required before hosting (Alternatives).

- A future table that forgets `force row level security` or a grant: the node-postgres pack gate checks RLS and a policy per table; grants are checked by each change's isolation test.
