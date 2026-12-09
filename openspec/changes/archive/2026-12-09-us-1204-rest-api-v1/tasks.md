# Tasks

## API
- [x] `records`: extract `listContacts`, `getContact`, `createContact` from the routes (person edits only for a person session); export from `index.ts`.
- [x] `decisions`: extract `listProposals` from `GET /proposals`, with the member-or-admin check on the caller's user id inside it; export from `index.ts`.
- [x] `agent-surface`: `apiV1Routes` (bearer middleware, four routes, error mapping), `createRateLimiter`, `openApiDocument`; export from `index.ts`; mount in `app.ts` and `main.ts`.
- [x] `workspaces/roles.ts`: skip the session check only for the exact path `/api/v1` or paths starting `/api/v1/`.
- [ ] `.env.example`: add `API_RATE_LIMIT_PER_MINUTE` (name only). Blocked: developers cannot edit `.env*`; see NOTES.md.

## Tests (named by the scenarios)
- [x] `apps/api/src/capabilities/agent-surface/v1-auth.test.ts`, `v1-contracts.test.ts`, `v1-ratelimit.test.ts`
- [x] `apps/api/src/capabilities/agent-surface/v1-records.db.test.ts`
