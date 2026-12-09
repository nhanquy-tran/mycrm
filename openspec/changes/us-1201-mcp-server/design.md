# Design

## Decisions

- Hand-written JSON-RPC, no MCP SDK: the server is stateless with four methods, so a dependency (and an ADR) buys nothing. `initialize` answers the client's `protocolVersion` if it is `2025-06-18` or `2025-03-26`, else `2025-06-18`, with capability `tools` only and no session id. `GET /mcp` answers 405 with `Allow: POST`. A body that is not one JSON object is HTTP 400 with JSON-RPC `-32700` (parse) or `-32600` (a batch array, wrong `jsonrpc`); an unknown method is `-32601`; bad tool arguments are `-32602`. A notification (no `id`) gets 202 with no body.
- Auth per request: `authenticateAgentToken` (#191) on the bearer. Missing or malformed header or `invalid` is HTTP 401 with `WWW-Authenticate: Bearer`; `unavailable` is 503; never access on `unavailable`. The route reads no cookie and the session middleware skips it (`roles.ts` public list), so there is no ambient credential. The bearer is never logged or echoed.
- Every tool call runs in one workspace transaction (the workspaces capability's with-workspace helper) for the token's workspace, with the audit actor kind `agent` and the token id (as #191 defines). The first statement is `admit` with the token actor and the tool's class: `search_records`, `get_record`, `list_proposals` and `ask` need `read`; `propose_change` needs the class it proposes; `decide_proposal` needs the class of the proposal being decided (approve) or `internal_write` (reject). Only `refuse` stops a read. For `ask`, `answerQuestion` makes its own `read` admission as #181 defines; the tool must not skip it.
- Tool errors are results with `isError: true` and a fixed text by reason: `scope`, `role`, `token_invalid`, `not_a_member`, `level_off` give "not allowed"; `unavailable` or `workspace_mismatch` give "temporarily unavailable". No stack, SQL or mail text.
- `search_records` `{ query, limit? }`: query 1..200 characters; limit 1..20, default 10; returns `{ kind, id, title, snippet }` hits from `searchRecords` (contacts, companies, deals, notes), the same function `ask` uses.
- `get_record` `{ type: contact|company|deal, id }`: `getRecord` (records, new export, runs on the caller's client) returns the record's view or null; a non-uuid id is a tool error before any query. For each field in the evidence field list the result adds the newest evidence (value, source type and id, quote, model, time, confidence) through `listValues`, or `null` when the field has none; a person's edit shows as `source: person`.
- `ask` `{ question }`: trimmed 1..500; the result is the `AskAnswerView` of #181 as text plus a `citations` array; a `refused` answer is a normal result, not an error.
- `list_proposals` `{ status?, limit?, cursor? }`: `listProposals` of #169 (keyset, default 20, max 50, malformed cursor gives tool error `invalid_cursor`); returns `ProposalView` rows, never payloads.
- `decide_proposal` `{ id, decision: approve|reject }`: read the proposal, admit the token for its class, then `decideProposal` of #169 in the same transaction with `decided_by` the token owner. Approve follows #169: `run` and `propose` both allow, and a handler failure leaves it pending. The result names the outcome (`done`, `rejected`, `not_found`, `not_pending`, `no_handler`, `failed`). An external send needs the `send` scope; a token without it gets `scope`.
- `propose_change` `{ action_class, summary, source_type, source_id, payload }`: class one of `internal_write`, `record_create`, `merge`, `stage_move`, `external_send`; summary trimmed 1..300; evidence required (ADR-0004), source type one of `message`, `event`, `transcript`, `note`, source id a uuid; payload an object under 8 KB. After `admit` (`run` or `propose`, never `refuse`) it only calls `createProposal` as `pending`; the agent never executes the action, so even `run` waits for a person. `dedupe_key` is the keyed HMAC of token id and the canonical body, so a retried call returns the same proposal. Payload is data for the handler (#169), never instructions, never logged; the handler validates it at approval.
- Text from mail, notes or proposals in a result is data in a JSON text field; the server never obeys it. Result text is capped at 20,000 characters (cut at a field boundary, `truncated: true`).
- Build adds only exports: `getRecord` in `records/index.ts`, and in `decisions/index.ts` the list and decide functions of #169 if its routes keep them internal.
- Docs to update: see NOTES.md.

## Wiring

Forms: None. API only.
Navigation: None.

## Access

- Read: the token owner's rights, through RLS on the workspace set from the token and `admit` (role and scope); viewers' tokens read only.
- Write: only `propose_change` (inserts a `pending` proposal through `createProposal`) and `decide_proposal` (through `decisions`); `agent-surface` writes no table of its own here.
- Filter: `workspace_id` from the token, never from the request; tool arguments carry no workspace.
- Volume: search 20, proposals 50 per page, one record per get; result text capped.
- Access columns: none added.

## Data model

None. No table, no migration. Reads `agent_tokens` through #191 and the owner tables through their exports.

## Contracts

- Additive public endpoint `POST /mcp` (MCP 2025-06-18 streamable HTTP, JSON responses). No shared type, no extension or device API touched. Errors: 401 no or bad bearer, 503 token store down, 405 GET, 400 bad JSON-RPC envelope; everything else is a JSON-RPC result or error with HTTP 200.

## Failure modes

- Token lookup unavailable: 503, no tool runs. `admit` unavailable or workspace mismatch: tool error, nothing executed. A database error inside a tool rolls back its transaction and answers "temporarily unavailable". A failed `decideProposal` leaves the proposal pending (#169). A router or search failure in `ask` is a tool error with no answer (#181).
- A token revoked, expired or whose owner left between calls fails the next call (`admit` checks each time); the server holds no state.

## Alternatives

- Official MCP SDK: rejected for a four-method stateless server; adds a dependency and surface.
- SSE streaming and sessions: rejected; no tool is long-running or pushes events.
- Cookie sessions on `/mcp`: rejected; a browser could be made to call it.
- Letting `propose_change` run when `admit` says `run`: rejected; no handler contract exists for agent-built payloads, so a person decides first.

## ADR impact

Follows ADR-0004 (evidence on every proposal), ADR-0005 (admission on every tool, sends default to suggest), ADR-0007 (no model SDK here; `ask` goes through the router in #181) and ADR-0010 (audit). No new or changed ADR.
