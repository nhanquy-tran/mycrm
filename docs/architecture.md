# mycrm architecture

How mycrm is put together: the context, the modules and their rules, how a request and an AI call flow, and how it is deployed. Decisions behind it are in [decisions/](decisions/README.md); what each part must do is in `openspec/specs/`.

Status: day 1 of the build (9 Dec 2026). Parts marked *(planned)* arrive with later milestones in [build-plan.md](build-plan.md).

## 1. Context

```mermaid
flowchart LR
  user([Small-business user<br/>browser]) -->|HTTPS| mycrm[mycrm]
  agent([Claude / ChatGPT<br/>over MCP]) -->|OAuth + scoped token| mycrm
  mycrm -->|OIDC sign-in, Gmail + Calendar read| google[Google]
  mycrm -.->|planned: Graph mail + calendar| ms[Microsoft 365]
  mycrm -->|classify, extract, synthesise| llm[Model providers<br/>Anthropic · OpenAI-compatible · Ollama]
```

mycrm reads mail and calendar (never sends without approval, ADR-0005), turns them into records with evidence (ADR-0004) and memory (ADR-0006), and lets people and agents act within an autonomy level per action class.

## 2. Modular view

npm workspaces, TypeScript strict, one repository:

| Workspace | Role | Main dependencies |
|---|---|---|
| `apps/web` | React + Vite single-page app; routes by path; talks only to `/api` | `@mycrm/shared` |
| `apps/api` | Hono HTTP API on Node; all business rules; one folder per capability | `@mycrm/db`, `@mycrm/ai`, `@mycrm/shared` |
| `apps/worker` | Background jobs on Postgres (sync, 90-day onboarding backfill, extraction, briefs); runs each job independently so one failure does not stop the rest | `@mycrm/db`, `@mycrm/ai` |
| `packages/db` | SQL migrations, migration runner, pool, per-request workspace context | `pg` |
| `packages/ai` | The AI router (ADR-0007): task registry, providers, cost cap, egress log | none outside the router |
| `packages/shared` | Types shared by web and API, secret helper (ADR-0009) | none |

### Capabilities

Every folder directly under `apps/api/src/capabilities/` and `packages/*/src/` is a capability. Capabilities follow the feature map:

```mermaid
flowchart TB
  subgraph api[apps/api/src/capabilities]
    workspaces[workspaces<br/>F-01 users, members, roles, sessions, sign-in]
    audit[audit<br/>F-01 audit log]
    connections[connections<br/>F-02 mailbox connect]
    capture[capture *planned*<br/>F-03]
    records[records *planned*<br/>F-04..F-06]
    decisions[decisions *planned*<br/>F-07]
    memory[memory *planned*<br/>F-08]
    ask[ask, briefs, customisation *planned*<br/>F-09..F-11]
    mcp[agent-surface *planned*<br/>F-12]
  end
  subgraph ai[packages/ai/src]
    router[router]
    providers[providers]
    cost[cost]
    egress[egress]
  end
  subgraph db[packages/db]
    context[workspace context<br/>withWorkspace]
    migrations[(migrations)]
  end
  workspaces & audit & connections & capture & records & decisions & memory & ask & mcp --> context
  capture & records & memory & ask & mcp --> router
  router --> providers & cost & egress
```

Rules, enforced by the factory gates (node-postgres pack, `modules` in `.factory/config.yml`):

1. **Import only an index.** Code outside a capability imports only its `index.ts`; deep imports fail the gate.
2. **One owner per table.** Each `create table` has `-- owner: <capability>` on the line before; only that capability inserts, updates or deletes. Others call its index. Reads are free.
3. **One admission function** (ADR-0005, planned in F-07): every action by a person, the AI or an agent is checked for workspace, role, token scopes and autonomy level in one place.
4. **One AI router** (ADR-0007): no model SDK or model host is called outside `packages/ai`; a lint rule enforces it.

The MCP server (`agent-surface`, #192) is stateless JSON-RPC over streamable HTTP at `POST /mcp`; every tool call signs in with an agent token and goes through the admission function.

### Data and isolation

```mermaid
flowchart LR
  req[HTTP request] --> session[requireSession<br/>cookie → session hash lookup]
  session --> role[role middleware<br/>viewer reads, member writes, admin manages]
  role --> ctx["withWorkspace(id, actor)<br/>BEGIN; SET LOCAL ROLE mycrm_app;<br/>set_config('app.workspace_id', id, true)"]
  ctx --> sql[(Postgres 17<br/>FORCE ROW LEVEL SECURITY on every table)]
  sql --> audit[(audit_events<br/>append-only, trigger on every write)]
```

- Every workspace table has `workspace_id`, forced row-level security and a policy on `nullif(current_setting('app.workspace_id', true), '')::uuid`: no workspace set means no rows.
- Queries run as the non-owner role `mycrm_app` inside a transaction; a test proves it (WSP-03) and an isolation harness tries cross-workspace reads and writes on every table (WSP-60..67).
- Credentials (Google refresh tokens, a workspace's own AI key) are encrypted with AES-256-GCM and a key outside the database (ADR-0009).
- AI-written values carry evidence; a person's edit wins (ADR-0004). Memory facts are bi-temporal and never deleted (ADR-0006).
- Before any hosting, a separate non-superuser login role replaces `SET LOCAL ROLE` on the owner pool (hosting gate H1 in the build plan).

### An AI call

```mermaid
sequenceDiagram
  participant C as capability (e.g. capture)
  participant R as ai.run (router)
  participant B as cost cap
  participant E as egress log
  participant P as provider
  C->>R: run(task, input, ctx)
  R->>B: tier for this workspace (step down at 80%, stop non-essential at 100%)
  B-->>R: tier or refused
  R->>E: write row (task, provider, model, data classes; never content)
  R->>P: request
  P-->>R: output or error
  R->>R: validate against the task's output schema
  R->>E: outcome, tokens, cost
  R->>B: add spend
  R-->>C: typed output or coded error (never fabricated output)
```

The provider comes from the workspace resolver (`packages/ai/src/providers/settings.ts`): a workspace with no row in `ai_provider_settings` uses the platform Anthropic provider; a workspace with a row uses its own provider, with the API key stored as AES-256-GCM ciphertext bound to the workspace id. If the key does not decrypt or the endpoint is refused, the run fails with `provider_error` and never falls back to the platform provider. Admins manage the row through `/api/settings/ai-provider`.

## 3. Deployment view

### Local and self-hosted (now)

One `docker compose up --build` runs the whole product as a single workspace (`MYCRM_MODE=single`):

```mermaid
flowchart LR
  browser([Browser]) -->|:8090| web[web<br/>nginx: SPA + /api proxy]
  web -->|/api → :8080| api[api<br/>Node + Hono]
  api --> db[(db<br/>pgvector/pgvector:pg17)]
  worker[worker<br/>Node, 60 s tick] --> db
  migrate[migrate<br/>one-shot, runs before api] --> db
  api & worker -->|HTTPS| ext[Google · model providers]
```

| Container | Image (Dockerfile target) | Notes |
|---|---|---|
| `db` | `pgvector/pgvector:pg17` | Health check; data in a named volume |
| `migrate` | `migrate` | Applies `packages/db/migrations` in order, each in its own transaction; exits |
| `api` | `api` | Port 8080 inside the network; `/healthz`, `/readyz` |
| `worker` | `worker` | No port |
| `web` | `nginx:1.29-alpine` with the built SPA | Port 8090 on the host |

Configuration comes from environment variables listed by name in `.env.example` (values only in a local `.env`). Dev-only defaults for `POSTGRES_PASSWORD` and `SESSION_SECRET` must be overridden by self-hosters (hosting gate H2).

### Hosted multi-workspace (after the 5-day build)

Same images, `MYCRM_MODE=multi`. Choice of host is deferred (ADR-0001). Preconditions in the build plan: separate login role (H1), secrets from a secret store, Google app verification for Gmail scopes, backups and a deployment record per release in [traceability/deployments.md](traceability/deployments.md).

### CI view

| Workflow | When | What |
|---|---|---|
| `ci.yml` / `check` | Every PR and push to main | Postgres service, migrations, typecheck, lint, tests with coverage, build |
| `ci.yml` / `stack-smoke` | Every PR and push to main | `docker compose up --build --wait`, `GET /api/readyz` |
| `factory / pack-ci`, `spec-gate`, `security` | PRs | Migration rules, RLS and owner checks, module boundaries, spec rules, secret and dependency scans |
| `factory-product.yml` | Risk-high and UI PRs, nightly | Compose stack + Playwright: every page opens, screenshots |
| `codeql` | PRs and weekly | Static security analysis |

How the factory builds and merges changes is in [factory-workflow.md](factory-workflow.md).
