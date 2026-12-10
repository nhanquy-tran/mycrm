# mycrm

The CRM that fills itself, shows its sources and asks before it acts. Free for your people, hosted or yours to run.

Private, source-available under the [Business Source License 1.1](LICENSE). Built by the [AI factory](https://github.com/nhanquy-tran/ai-factory).

## Run it

```bash
docker compose up --build        # http://localhost:8090
```

## Work on it

Node 22+, Docker.

```bash
npm install
docker compose up -d db
DATABASE_URL=postgres://mycrm:mycrm-dev-only@localhost:5432/mycrm npm run db:migrate
npm run check      # typecheck, lint, tests
npm run build
npx playwright install chromium   # once
npm run e2e:stack  # end-to-end journeys (ADR-0016) in a throwaway Compose project
npm run e2e        # the same against a running stack (E2E_BASE_URL, default http://localhost:8090)
```

Busy ports: set `MYCRM_WEB_PORT` and `MYCRM_DB_PORT` for both Compose and the journeys.

## Where things are

| What | Where |
|---|---|
| Build plan and status | [docs/build-plan.md](docs/build-plan.md) |
| Architecture (modules, data, deployment) | [docs/architecture.md](docs/architecture.md) |
| How the AI factory builds mycrm | [docs/factory-workflow.md](docs/factory-workflow.md) |
| Features and stories (source of truth) | [docs/product/feature-map.yml](docs/product/feature-map.yml) |
| Traceability model and matrix | [docs/traceability/](docs/traceability/README.md) |
| Decisions | [docs/decisions/](docs/decisions/README.md) |
| Specs (current behaviour, work in progress) | `openspec/specs/`, `openspec/changes/` |
| Market and competitor research | [docs/research/](docs/research/README.md) |
