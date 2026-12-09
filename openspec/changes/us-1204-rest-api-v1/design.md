# Design

## Decisions

- Auth: a `/api/v1/*` middleware reads `Authorization: Bearer <secret>`, calls `authenticateAgentToken` (#191) and keeps workspace, user, scopes and the token actor. Missing header, other scheme, or `invalid` is 401 `unauthorized` with `WWW-Authenticate: Bearer`; `unavailable` is 503 `unavailable`, never access. It runs for every path under `/api/v1/` including unknown ones, so an unknown path without a token is 401, not 404. Cookies are never read here (no CSRF surface). Only `GET /api/v1/openapi.json` skips it.
- The session middleware (workspaces `roles.ts`) calls `next()` only when the path is exactly `/api/v1` or starts with `/api/v1/`, as for `PUBLIC_ROUTES`; any other path, such as `//api/v1/contacts` or `/api/v1x`, gets the session check as today, so without a session it is 401 and never reaches a v1 route; the v1 middleware is mounted before any v1 route in the same router, so no v1 route can exist without it.
- Order per request: authenticate, rate limit (key: token id, so only valid tokens create entries), then one workspace transaction `withWorkspace(pool, workspaceId, fn, { kind: "agent", id: tokenId })` in which `admit` (#191 token variant) runs first with the class (`read` or `record_create`), then the query.
- `admit` answers map: `run` proceeds; `propose` on `record_create` is 409 `approval_required`, nothing written (an API write carries no evidence a proposal could hold, ADR-0004, so no proposal is made); `refuse` reasons: `token_invalid` 401, `scope` 403 `insufficient_scope`, `role` and `not_a_member` 403 `forbidden`, `level_off` 403 `action_off`, `unavailable` 503, any other 403 `forbidden`.
- Scopes: GET routes need `read`, POST contacts needs `write` (via `record_create`). A viewer-owned token can read contacts only: proposals stay closed to viewers (below).
- Contacts: the shared contact view, as `/records/contacts` returns. List: `limit` 1..100 default 50, keyset on `(created_at, id)` newest first, base64url cursor, malformed cursor or limit 400 `invalid_request`; optional company filter (non-uuid 400). Get: non-uuid id 404 before any query; absent or another workspace's 404. Create: same body rules as the records POST (first name required; unknown company 400 `company_not_found`); 201 with the view; a body that is not JSON is 400.
- Create attribution: `createContact` is the records POST logic moved into a function, writing the row and, only when the caller is a person session, the person edits, in one transaction. A token write records no person edit (see Lead decisions): its values are the row's plain values, not a person's typed edit, so they do not outrank later evidence-backed AI values (ADR-0004), and a person's edit still wins over both. The audit actor is kind `agent` with the token id (ADR-0010), which records who wrote the row. Contact fields are data, never instructions.
- Proposals: `listProposals` is the keyset list of #169 on the caller's transaction (`status` filter, limit 1..100, default 50); the view has no payload. Read-only; no approve or reject route. The inbox rule of #169 (members and admins only, viewers refused) moves into `listProposals`: it takes the caller's user id and, in the same transaction and before reading any proposal, reads that user's role from `workspace_members`; a viewer or a missing membership is refused, which the inbox route answers 403 as today and the v1 route answers 403 `forbidden`. So a viewer-owned read token gets 403 on `/api/v1/proposals` while `/api/v1/contacts` still answers 200; if the role read fails it is 503, never a list.
- Rate limit: in-memory fixed window per token id, default 120 requests per 60 s (`API_RATE_LIMIT_PER_MINUTE` overrides; name only in `.env.example`). Over the limit: 429 `rate_limited`, `Retry-After` seconds to window end, no database call. Per process, which fits the single api process of the compose deployment; expired windows are dropped on each hit. If the limiter throws, the route answers 503 (fail closed).
- Contract: `openApiDocument` is an OpenAPI 3.1 literal with the four routes, bearer security scheme, error schema and the response codes above. A test keeps it true: every documented method and path is mounted and every mounted `/api/v1` route is documented. Served as JSON with `Cache-Control: public, max-age=300`.
- Error bodies are `{ error: code }`; no token text or contact values in logs or errors.
- The build edits `index.ts` exports (append-only) and extracts functions from the records and decisions routes; each table is still written only by its owner.

## Lead decisions

- Token writes are not person edits (architect medium, ADR-0004). The safest reading of "a person's edit wins" is that only a person typing in the app creates a person edit; an integration or agent behind a token does not. So `POST /api/v1/contacts` writes the row with no person-edit rows, and the audit log (actor kind `agent`, token id) records who wrote it. No new evidence source, rank or ADR change is added; ADR-0004 and the proposed ADR-0011 stand as written. If the owner later wants token writes to outrank AI values, that needs a new source and rank in an ADR, not this change.
- Viewers never read proposals through a token (architect high): the rule lives in `listProposals`, shared by the inbox and v1, so the two surfaces cannot drift.

## Wiring

Forms: None. API only.
Navigation: None.

## Access

- Read: a valid token whose scope and owner role allow `read`, limited by the existing RLS on `app.workspace_id`; the workspace comes from the token row, never from the request. Proposals also need an owner who is admin or member, checked in `listProposals` (viewers 403).
- Write: `POST /api/v1/contacts` only, through `records` as the app role; needs scope `write` and an owner who is admin or member.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy; query parameters filter on top.
- Volume: pages of at most 100 by keyset; no unbounded read.
- Access columns: none added; the token's workspace and scopes are fixed by #191.

## Data model

None. No table, column or stored data is added; rate-limit counters live in memory and are lost on restart.

## Contracts

- New public contract `/api/v1` and its OpenAPI document. Shared contact and proposal views are reused. Later changes are additive; a breaking change needs `/api/v2`. No extension or device API touched.
- Errors: 400 `invalid_request`, `company_not_found`; 401 `unauthorized`; 403 `insufficient_scope`, `forbidden`, `action_off`; 404 `not_found`; 409 `approval_required`; 429 `rate_limited`; 503 `unavailable`.

## Failure modes

- `authenticateAgentToken`, `admit`, the limiter or a query failing: 503, nothing written; the create is one transaction with its edit rows and audit, so a failing audit trigger rolls it back.
- Any non-run admission leaves data untouched.
- The owner-role read for proposals failing: 503, no proposal returned.
- Malformed JSON, cursors and ids never reach the database.

## Alternatives

- Reuse the session routes with a token fallback: rejected; one middleware gap would let tokens or cookies cross over, and scopes need `admit` per request.
- Create a proposal when `admit` says propose: rejected for now; no evidence reference exists for an API write.
- Record token writes as the owner's person edits: rejected; an automated caller would outrank evidence-backed AI values, against ADR-0004.
- A new agent evidence source with its own rank: rejected for now; it changes the evidence schema and ADR-0004, which needs the owner.
- Database-backed rate limit: rejected; one process today and a table is new stored data (ADR needed).
- Generate routes from a YAML contract: rejected; adds a dependency, the consistency test gives the same guarantee.

## ADR impact

Follows ADR-0004 (a token write is not a person edit, so it never outranks AI values), ADR-0005, ADR-0010 and the proposed ADR-0011 (#191). No new or changed ADR.
