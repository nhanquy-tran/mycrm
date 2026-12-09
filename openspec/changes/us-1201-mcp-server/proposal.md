Depends on: #191, #169, #181
Touches: agent-surface, apps/api/src/app.ts, apps/api/src/main.ts, apps/api/src/capabilities/workspaces/roles.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/capabilities/decisions/index.ts

Story: US-1201
Feature: F-12
Implements #192
Requirement IDs: AGT-10..19

# MCP server over streamable HTTP with agent-token sign-in

## Why

US-1201: a member connects Claude or ChatGPT to the CRM over MCP and works from the assistant. The agent signs in with the personal token of US-1202 (#191); every tool goes through the one admission function (ADR-0005), so the agent never does more than its scopes and its owner's role allow.

## What changes

- `POST /mcp` in `agent-surface` (`mcpRoutes`): stateless JSON-RPC 2.0 over streamable HTTP, answered as plain JSON (no stream, no session). Methods `initialize`, `ping`, `tools/list`, `tools/call`; notifications get 202.
- Sign-in: `Authorization: Bearer mcrm_at_...` resolved by `authenticateAgentToken` (#191). `/mcp` is public to the session middleware, so a browser cookie never counts.
- Six tools: `search_records` (`searchRecords` of #181), `get_record` (`getRecord`, a new read export of `records`, plus newest evidence per field through `listValues`), `ask` (`answerQuestion` of #181), `list_proposals` (`listProposals`), `decide_proposal` (`decideProposal`; both of #169) and `propose_change` (`createProposal` of #169).
- Mounted in `app.ts`; `roles.ts` lists `POST /mcp` and `GET /mcp` as public; `main.ts` passes the pool.

## Out of scope

- MCP OAuth sign-in (token only), SSE streaming, server-initiated messages, sessions, resources and prompts, JSON-RPC batches.
- Widgets in Claude or ChatGPT (US-1203) and the REST API (US-1204).
- Any write tool other than deciding and proposing; the agent never writes a record directly.
- Rate limits, last-used tracking, a web page.
