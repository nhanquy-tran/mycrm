# Tasks

## API
- [ ] `records`: extract `listContacts`, `getContact`, `createContact` from the routes; export from `index.ts`.
- [ ] `decisions`: extract `listProposals` from `GET /proposals`; export from `index.ts`.
- [ ] `agent-surface`: `apiV1Routes` (bearer middleware, four routes, error mapping), `createRateLimiter`, `openApiDocument`; export from `index.ts`; mount in `app.ts` and `main.ts`.
- [ ] `workspaces/roles.ts`: skip the session check under `/api/v1/`.
- [ ] `.env.example`: add `API_RATE_LIMIT_PER_MINUTE` (name only).

## Tests (named by the scenarios)
- [ ] `apps/api/src/capabilities/agent-surface/v1-auth.test.ts`, `v1-contracts.test.ts`, `v1-ratelimit.test.ts`
- [ ] `apps/api/src/capabilities/agent-surface/v1-records.db.test.ts`
