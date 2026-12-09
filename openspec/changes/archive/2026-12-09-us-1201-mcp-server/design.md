# Design

## Decisions

- Hand-written JSON-RPC, no MCP SDK: the server is stateless with four methods, so a dependency (and an ADR) buys nothing; the official SDK adds no service, but its server transport brings session machinery this design does not use. `initialize` answers the client's protocol version if it is `2025-06-18` or `2025-03-26`, else `2025-06-18`, with capability `tools` only and no session id. `GET /mcp` answers 405 with `Allow: POST`. A body that is not one JSON object is HTTP 400 with JSON-RPC `-32700` (parse) or `-32600` (a batch array, wrong `jsonrpc`); an unknown method is `-32601`; bad tool arguments are `-32602`. A notification (no `id`) gets 202 with no body.
- Origin (MCP transport rule, a second layer behind bearer-only auth): a request with an `Origin` header whose value is not exactly the origin of `PUBLIC_URL` is HTTP 403 before the token is read. A request without `Origin` (server-side and desktop clients) goes on to auth. An empty `PUBLIC_URL` makes every request with an `Origin` header a 403 (fail closed): browser clients fail, server-side clients still work.
- Auth per request: the token authentication of #191 (authenticateAgentToken) on the bearer. Missing or malformed header or `invalid` is HTTP 401 with `WWW-Authenticate: Bearer`; `unavailable` is 503; never access on `unavailable`. The route reads no cookie and the session middleware skips it (`roles.ts` public list), so there is no ambient credential. The bearer is never logged or echoed.
- Transactions: every tool except `ask` runs in one workspace transaction (the with-workspace helper of `workspaces`) for the token's workspace with audit actor kind `agent` and the token id, as #191 and #193 do. Its first statement is `admit` with the `agent_token` actor that the #191 authentication returns, and the tool's class: `search_records`, `get_record`, `list_proposals` and `ask` need `read`; `propose_change` needs the class it proposes; `decide_proposal` (reject) needs `internal_write`. By the #191 scope map that is scope `draft` (`internal_write` draft; `record_create`, `merge`, `stage_move` write; `external_send` send), so rejecting, like proposing an `internal_write`, needs a `draft` token. A read goes on with `run` or `propose`; only `refuse` stops it. Every capability call below takes that transaction's client.
- Tool errors are results with `isError: true` and a fixed text by reason: `scope`, `role`, `token_invalid`, `not_a_member`, `level_off` give "not allowed"; `unavailable` or `workspace_mismatch` give "temporarily unavailable". No stack, SQL or mail text.
- `search_records` `{ query, limit? }`: query 1..200 characters; limit 1..20, default 10; returns `{ kind, id, title, snippet }` hits from the records search of #181, searchRecords(client, question, limit): contacts, companies, deals, notes.
- `get_record` `{ type: contact|company|deal, id }`: `getRecord(client, type, id)` (records, new export) returns the record's view or null; a non-uuid id is a tool error before any query. For each field in the evidence field list the result adds the newest evidence (value, source type and id, quote, model, time, confidence) through `listFieldEvidence(client, recordTable, recordId, fields)`, a new `evidence` export: one query on the caller's client (newest row per field, `distinct on (field)`), run in the same token transaction right after `getRecord`, so a token revoked before the call gets no evidence; `null` when the field has none; a person's edit shows as `source: person`. The existing evidence list read opens its own transaction as the system actor, so the tool never uses it.
- `ask` `{ question }`: trimmed 1..500. The #181 answer function opens its own workspace transaction with the member as actor and admits as the internal `agent` actor, so the tool cannot wrap it. The tool first runs the token `admit` (class `read`) in its own short transaction and closes it; only then it calls answerQuestion(pool, { workspaceId, userId, question }) with the token's workspace and owner. That returns the #181 answer view, or throws its not-allowed or unavailable error: not-allowed maps to "not allowed", anything else to "temporarily unavailable". #181 refuses reads at level `suggest`, so at `suggest` the other read tools answer and `ask` is "not allowed"; it is the only read that differs. A `refused` answer is a normal result with its citations array; the answer text is data.
- `list_proposals` `{ status?, limit?, cursor? }`: listProposals(client, userId, { status, limit, cursor }) as #193 extracts it from #169, with the token owner as user: newest first, keyset, the MCP limit default 20, max 50. A viewer owner is refused inside it ("not allowed"). A malformed cursor is tool error `invalid_cursor`, an unknown status `-32602`. Rows are the #169 proposal view, never payloads.
- `decide_proposal` `{ id, decision: approve|reject }`:
  - `approve` is refused for every token with tool error `person_approval_required` ("a person approves this in the app") before any query; the proposal is untouched. An agent token may call `propose_change`, so letting it approve would let one token run a handler, an external send included, with no person's decision (ADR-0005).
  - `reject`: after `admit` (`internal_write`), `rejectProposal(client, id, decidedBy)` with `decidedBy` the token owner. It is the #169 reject (the guarded `pending -> rejected` update) moved into a `decisions` export that the inbox route also uses; it runs on the caller's client and returns `rejected`, `not_found` (absent, another workspace, non-uuid) or `not_pending`. No handler and no second `admit` run. The #169 update policy is tenant-only and its audit trigger takes the actor the workspace transaction sets, so a token transaction (actor kind `agent`, token id) with `decided_by` set passes the transition and audit triggers; AGT-16 tests this against the real migrations. If #169 lands with a policy that requires a person actor, #169 changes first.
- `propose_change` `{ action_class, summary, source_type, source_id, payload }`: class one of `internal_write`, `record_create`, `merge`, `stage_move`, `external_send`; summary trimmed 1..300; payload an object under 8 KB. Evidence (ADR-0004) is required and checked: source type `message`, `event` or `note`, source id the uuid of that row. `hasSource(client, type, id)` is true only if the row is visible under RLS in the token's workspace: `capture` answers `message` (a released capture item only; held mail is never evidence) and `event` (a calendar event), `records` answers `note`. False is `-32602` `source_not_found`; `transcript` is `-32602` until a transcript table exists. After `admit` (`run` or `propose`, never `refuse`) it only calls the #169 create function as `pending`; the agent never executes the action, so even `run` waits for a person. `dedupe_key` is HMAC-SHA256 keyed with `SESSION_SECRET` (label `mcp-proposal`, as #191 keys tokens) over the token id and the canonical JSON of the arguments, so a retry from the same token returns the same proposal. Payload is data for the handler (#169), never instructions, never logged; the handler validates it at approval.
- Text from mail, notes or proposals in a result is data in a JSON text field; the server never obeys it. Result text is capped at 20,000 characters (cut at a field boundary, `truncated: true`).
- Build adds only exports: `getRecord` and `hasSource` (note) in `records/index.ts`, `hasSource` (message, event) in `capture/index.ts`, `listFieldEvidence` in `evidence/index.ts`, `rejectProposal` in `decisions/index.ts`. Build after #170, #191, #169, #181 and #193 land: `rejectProposal` moves code in `decisions/routes.ts` that #170 and #193 also touch. It uses the list function #193 exports and the create function #169 exports.
- Docs to update: see NOTES.md.

## Lead decisions

- Approval stays with a person (architect high 1, option a): `decide_proposal` rejects only. No `proposals` migration and no creator columns. Approving from the assistant waits for MCP OAuth and widgets (US-1203) under a later ADR.
- A token reject sets `decided_by` to the token owner (the transition trigger needs a decider); the audit row (actor kind `agent`, token id) records that a token did it, as #193 does for token writes.
- A token reject needs class `internal_write` above `off`; when an admin sets it to `off`, a token cannot reject (intended, tested in AGT-18 by level off). US-0703 (#171) should read the audit actor to tell a token's reject from the owner's.
- `ask` is refused at read level `suggest`, as #181 decides; the other read tools follow the token `admit` and answer.
- Evidence must point at a row of the token's workspace; transcripts are not accepted as agent evidence until a transcript table exists.

## Wiring

Forms: None. API only.
Navigation: None.

## Access

- Read: the token owner's rights, through RLS on the workspace set from the token and `admit` (role and scope); a viewer's token reads records and asks, never proposals, and writes nothing.
- Write: only `propose_change` (inserts a `pending` proposal through the #169 create function) and `decide_proposal` reject (through `decisions`). Scopes follow the #191 map: reject and an `internal_write` proposal need `draft`; `record_create`, `merge` and `stage_move` proposals need `write`; an `external_send` proposal needs `send`. `agent-surface` writes no table of its own here.
- Filter: `workspace_id` from the token, never from the request; tool arguments carry no workspace.
- Volume: search 20, proposals 50 per page, one record per get, one row per evidence check; result text capped.
- Access columns: none added.

## Data model

None. No table, no migration. Reads `agent_tokens` through #191 and the owner tables through their exports.

## Contracts

- Additive public endpoint `POST /mcp` (MCP 2025-06-18 streamable HTTP, JSON responses). No shared type, no extension or device API touched. Errors: 401 no or bad bearer, 403 foreign `Origin`, 503 token store down, 405 GET, 400 bad JSON-RPC envelope; everything else is a JSON-RPC result or error with HTTP 200.

## Failure modes

- Token lookup unavailable: 503, no tool runs. `admit` unavailable or workspace mismatch: tool error, nothing executed. A database error inside a tool rolls back its transaction and answers "temporarily unavailable". A failing evidence check is a tool error and stores nothing. A failed reject leaves the proposal pending. A router or search failure in `ask` is a tool error with no answer (#181).
- A token revoked, expired or whose owner left between calls fails the next call (`admit` checks each time); the server holds no state.

## Alternatives

- Official MCP SDK: rejected for a four-method stateless server; it adds a dependency and session machinery.
- SSE streaming and sessions: rejected; no tool is long-running or pushes events.
- Cookie sessions on `/mcp`: rejected; a browser could be made to call it.
- Token approval with creator columns on `proposals` (architect option b): rejected; it needs a `decisions` migration and an injected agent could still approve another agent's proposal.
- Letting `propose_change` run when `admit` says `run`: rejected; no handler contract exists for agent-built payloads, so a person decides first.
- Wrapping `ask` in the tool's transaction: rejected; #181 opens its own transaction with the member actor.

## ADR impact

Follows ADR-0004 (evidence on every proposal, checked to exist), ADR-0005 (admission on every tool; a person approves), ADR-0007 (no model SDK here; `ask` goes through the router in #181), ADR-0010 (audit) and the proposed ADR-0011 (#191, agent tokens). No new or changed ADR.
