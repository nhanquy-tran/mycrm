# Tasks

## Database
- [ ] Migration `NNNN_agent_tokens.sql`: table, RLS (owner-or-admin select and update, self-only insert), grants, audit trigger, `agent_token_lookup`; isolation-harness fixture.

## API
- [ ] `packages/shared`: `AgentScope`, `AgentTokenView`; `admit` actor variant `agent_token` with required `tokenId`.
- [ ] `agent-surface`: create, list, revoke routes and `authenticateAgentToken`; `index.ts`; mount in `app.ts` and `main.ts`.
- [ ] `decisions/admit.ts`: token checks before the level.

## Web
- [ ] Agent tokens client in `api.ts`; `AgentTokensPage`; the route and client prop in `Root.tsx`; the header link in `WorkspaceHeader.tsx`.

## Tests (named by the scenarios)
- [ ] `apps/api/src/capabilities/agent-surface/tokens.test.ts`, `tokens.db.test.ts`, `authenticate.db.test.ts`
- [ ] `apps/api/src/capabilities/decisions/admit-token.test.ts`
- [ ] `apps/web/src/AgentTokensPage.test.tsx`
