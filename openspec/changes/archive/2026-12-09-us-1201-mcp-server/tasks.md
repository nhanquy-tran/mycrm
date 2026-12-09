# Tasks

## API
- [x] `agent-surface`: `mcpRoutes` (envelope, Origin check, auth, six tools; `ask` admits in its own transaction first; `decide_proposal` refuses approve); `index.ts` export; mount in `app.ts`, pool in `main.ts`.
- [x] `workspaces/roles.ts`: add `POST /mcp` and `GET /mcp` to the public routes.
- [x] `records`: export `getRecord` and `hasSource` (note); `capture`: export `hasSource` (released message, calendar event).
- [x] `evidence`: export `listFieldEvidence(client, recordTable, recordId, fields)` (one `distinct on (field)` query on the caller's client).
- [x] `decisions`: move the #169 reject into `rejectProposal(client, id, decidedBy)`, used by the inbox route and MCP; export it from `index.ts`.

## Tests (named by the scenarios)
- [x] `apps/api/src/capabilities/agent-surface/mcp.test.ts`, `mcp-tools.db.test.ts`
