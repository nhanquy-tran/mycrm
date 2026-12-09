# ADR-0001: TypeScript end to end on Postgres

Status: accepted (owner, 2026-12-09)

## Context
mycrm must run as a hosted multi-workspace service and as a self-hosted single workspace from the same code. The AI factory's gates and cheap builders are proven on TypeScript. Mail sync needs long-running workers.

## Decision
- npm workspaces: `apps/web` (React + Vite), `apps/api` (Hono on Node), `apps/worker` (Node), `packages/shared`, `packages/db`.
- Postgres 17 with pgvector and pgcrypto; plain SQL migrations in `packages/db/migrations`, applied in order by `npm run db:migrate`; applied migrations never change.
- Jobs run on Postgres (no Redis) to keep the self-hosted footprint to 4 containers.
- Docker Compose is the self-hosted install and the local demo. Hosting choice deferred until after the 5-day build.

## Consequences
- The factory needs a `node-postgres` stack pack (upgrade U2).
- No Supabase services: auth, row-level security and storage are ours to build and test.
