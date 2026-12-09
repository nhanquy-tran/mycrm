# Design

## Decisions

- Scopes (`AgentScope`): `read`, `draft`, `write`, `send`, independent. A class needs one scope: `read` needs read; `internal_write` needs draft; `record_create`, `merge`, `stage_move` need write; `external_send` needs send; `delete` and `settings` need none a token can hold, so a token is always refused them (reason `scope`).
- Token format `mcrm_at_` plus 43 base64url characters (32 random bytes). Stored: keyed HMAC-SHA256 hex (label `agent-token`, key `SESSION_SECRET`, same helper style as session and invite tokens), never a plain hash, plus the first 12 characters as `prefix`.
- Rights ceiling in `admit` for an actor `{ kind: "agent", tokenId }`: the single statement of #166 also reads the token row and the owner's role from `workspace_members`. Order: tenant check (#166), unknown class, token missing, revoked or expired = refuse `token_invalid`, owner not a member = refuse `not_a_member`, class scope not in token = refuse `scope`, owner's role check as for a person (viewer only `read`) = refuse `role`, then the workspace level and plan cap of #166. An agent actor without `tokenId` keeps the #166 behaviour (internal workers).
- Create `POST /settings/agent-tokens` `{ name, scopes, expiresInDays }`: member or admin (viewer gets 403). `name` trimmed, 1..80 chars; `scopes` a non-empty array of known scopes, deduplicated; `expiresInDays` integer 1..365, default 90. Answers 201 with the view plus `secret`.
- Revoke `DELETE /settings/agent-tokens/:id`: `update ... set revoked_at = now() where id = $1 and revoked_at is null`; the owner or an admin; 204 also on repeat. Non-uuid id is 404 before any query; another workspace's token, or another member's token for a non-admin, is 404.
- List `GET /settings/agent-tokens`: the caller's own tokens, keyset on `(created_at, id)` newest first, limit 50, `next` cursor, malformed cursor 400 `invalid_cursor`. `AgentTokenView`: id, name, scopes, prefix, createdAt, expiresAt, revokedAt; never secret or hash.
- `authenticateAgentToken` hashes the bearer and calls a `security definer` function `agent_token_lookup(p_hash)` (the tenant is unknown before the lookup, as with `accept_invitation`). It returns token id, workspace, user and scopes only when not revoked, not expired and the owner is still a member. Result `ok`, `invalid` or `unavailable`; the caller answers 401 or 503 and never grants access on `unavailable`.
- Build edits only `admit.ts` in `decisions` (created by #166; hence the dependency); the table is read there, written only by `agent-surface`.
- Docs to update: see NOTES.md.

## Wiring

- Forms: the create form posts to `POST /settings/agent-tokens`; success shows the secret once with a copy button and adds the row, failure shows the field message (400) or "Try again" (503). Each revoke button calls `DELETE /settings/agent-tokens/:id`; success marks the row revoked, failure shows an error line. Styled with the elements and classes of the global stylesheet used by `ConnectionsPage`.
- Navigation: an "Agent tokens" link next to "Connections" in the settings nav; route `/settings/agent-tokens` in `apps/web/src/Root.tsx`.

## Access

- Read: a member reads only their own tokens; RLS limits rows to the workspace and the list query adds `user_id` = session user.
- Write: members insert rows for themselves; the owner or an admin sets `revoked_at`. Only `agent-surface` writes the table.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy; `user_id = session user` in the list.
- Volume: a person has few tokens; pages of 50, never over 1000 rows.
- Access columns: `user_id`, `workspace_id`, `scopes`, `expires_at`, `token_hash`. The app role may update only `revoked_at`, so nobody can widen scopes, change owner or extend expiry.

## Data model

- `agent_tokens(id uuid pk, workspace_id uuid not null references workspaces on delete cascade, user_id uuid not null references users on delete cascade, name text check (name = btrim(name) and length(name) between 1 and 80), scopes text[] check (cardinality(scopes) > 0 and scopes <@ array['read','draft','write','send']), token_hash text not null unique, prefix text not null, created_at, expires_at not null, revoked_at)`, preceded by `-- owner: agent-surface`. Migration `NNNN_agent_tokens.sql` takes the next free number at build time.
- ENABLE and FORCE RLS; select, insert, update policies for `mycrm_app` on the tenant setting; no delete policy (revoke keeps the row). Grants: select, insert, `update (revoked_at)`. Audit trigger (ADR-0010; column names only, so no hash in the log); isolation-harness fixture. `agent_token_lookup` is `security definer`, `set search_path = ''`, executable by `mycrm_app` only.
- Retention: rows stay with the workspace; revoked or expired rows are inert. Deleting the owner user cascades their tokens; nothing earned hangs on a token, and the audit log keeps the history. A person leaving the workspace disables their tokens through the member check. Existing rows: none.

## Contracts

- Shared types: `AgentScope`, `AgentTokenView`; the actor of `admit` gains `{ kind: "agent"; tokenId?: string }`, signature unchanged. No extension or device API is touched.
- Errors: no session 401; viewer 403; malformed body, bad name, empty or unknown scope, bad expiry 400 `invalid_request`; non-uuid or unknown id 404; database failure 503 `unavailable`.

## Failure modes

- Database error on create, list or revoke: 503, one statement each, nothing partly written; an audit trigger failure rolls back. On `admit`: refuse `unavailable`. On `authenticateAgentToken`: `unavailable`, never access.
- The secret exists only in memory and the one response; never stored, logged or in an error. If the response is lost the user revokes the unknown token from the list.
- Bearer text and token names are data, never instructions.

## Alternatives

- Hierarchical scopes: rejected; independent scopes state exactly what the agent may do.
- Plain sha256 of the token: rejected; keyed HMAC.
- Encrypt the secret (ADR-0009) to show it again: rejected; shown-once is the requirement.
- Reuse the sessions table: rejected; sessions carry the full role and no scopes.

## ADR impact

Follows ADR-0005, ADR-0009 (only a hash is kept) and ADR-0010. Proposes ADR 0011 (agent tokens).
