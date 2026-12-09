Depends on: #191, #169, #181, #193, #170
Touches: agent-surface, apps/api/src/app.ts, apps/api/src/main.ts, apps/api/src/capabilities/workspaces/roles.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/capabilities/capture/index.ts, apps/api/src/capabilities/evidence/index.ts, apps/api/src/capabilities/decisions/index.ts

Story: US-1201
Feature: F-12
Implements #192
Requirement IDs: AGT-10..19

# MCP server over streamable HTTP with agent-token sign-in

## Why

US-1201: a member connects Claude or ChatGPT to the CRM over MCP and works from the assistant. The agent signs in with the personal token of US-1202 (#191); every tool goes through the one admission function (ADR-0005), so the agent never does more than its scopes and its owner's role allow, and a person still makes every approval.

## What changes

- `POST /mcp` in `agent-surface` (`mcpRoutes`): stateless JSON-RPC 2.0 over streamable HTTP, answered as plain JSON (no stream, no session). Methods `initialize`, `ping`, `tools/list`, `tools/call`; notifications get 202. A browser `Origin` other than the API's own is refused.
- Sign-in: `Authorization: Bearer mcrm_at_...` resolved by the token authentication of #191. `/mcp` is public to the session middleware, so a browser cookie never counts.
- Six tools, on the same capability functions as REST v1 (#193), with the token actor:
  - `search_records`: the records search of #181;
  - `get_record`: `getRecord`, a new read export of `records`, plus the newest evidence per field through `listFieldEvidence`, a new client-based read export of `evidence`, in the same transaction;
  - `ask`: the answer function of #181;
  - `list_proposals`: the proposal list of #169 as #193 extracts it (members and admins only);
  - `decide_proposal`: reject only, through `rejectProposal`, a new `decisions` export; approve is refused, a person approves in the app;
  - `propose_change`: stores a `pending` proposal through the create function of #169, after its evidence source is found in the workspace through `hasSource` (new exports of `capture` and `records`).
- Mounted in `app.ts`; `roles.ts` lists `POST /mcp` and `GET /mcp` as public; `main.ts` passes the pool.

## Out of scope

- MCP OAuth sign-in (token only), SSE streaming, server-initiated messages, sessions, resources and prompts, JSON-RPC batches.
- Approving a proposal from an agent: it needs a person's sign-in, which comes with MCP OAuth and widgets (US-1203) under a later ADR.
- The REST API (US-1204).
- Any write tool other than rejecting and proposing; the agent never writes a record directly.
- Rate limits, last-used tracking, a web page.
