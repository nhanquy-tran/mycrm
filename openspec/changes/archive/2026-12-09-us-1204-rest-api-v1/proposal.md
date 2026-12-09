Depends on: #191, #169
Touches: agent-surface, apps/api/src/app.ts, apps/api/src/main.ts, apps/api/src/capabilities/workspaces/roles.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/capabilities/records/routes.ts, apps/api/src/capabilities/decisions/index.ts, apps/api/src/capabilities/decisions/routes.ts

Story: US-1204
Feature: F-12
Implements #193

# REST API v1 for integrations from the OpenAPI contract

## Why

US-1204: a developer wants a REST API described by an OpenAPI contract so anything can integrate. #191 gives agent tokens and `authenticateAgentToken`; this item is the first route surface that accepts them.

## What changes

- A versioned `/api/v1` subset in `agent-surface`, `apiV1Routes`, authenticated only by a bearer agent token (never the session cookie):
  - `GET /api/v1/contacts`, `GET /api/v1/contacts/:id` (scope `read`),
  - `POST /api/v1/contacts` (scope `write`, class `record_create`),
  - `GET /api/v1/proposals` (scope `read`, no payload).
- `GET /api/v1/openapi.json`: the contract as a typed literal, `openApiDocument`, public.
- A per-token rate limit, `createRateLimiter`: 429 with `Retry-After`.
- `records` and `decisions` export the list/get/create logic their own routes already use (contact list, get and create, and the proposal list) through `index.ts`; their routes call the same functions, behaviour unchanged.
- The session middleware lets `/api/v1/*` skip the session check; the v1 router authenticates every route but the contract itself.

## Out of scope

- Companies, deals, tasks, notes, PATCH, DELETE, approve and reject over the API; webhooks; MCP (US-1201); SDK generation.
- Idempotency keys, a shared (multi-process) rate-limit store, limiting unauthenticated attempts.
- Token management (done in #191).
