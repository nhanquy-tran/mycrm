# Design

## Decisions

- Scopes (`AgentScope`): `read`, `draft`, `write`, `send`, independent. A class needs one scope: `read` needs read; `internal_write` needs draft; `record_create`, `merge`, `stage_move` need write; `external_send` needs send; `delete` and `settings` need none a token can hold, so a token is always refused them (reason `scope`).
- Token format `mcrm_at_` plus 43 base64url characters (32 random bytes). Stored: keyed HMAC-SHA256 hex (label `agent-token`, key `SESSION_SECRET`, same helper style as session and invite tokens), never a plain hash, plus the first 12 characters as `prefix`.
- Token actor: the actor argument of `admit` gains a separate variant `{ kind: "agent_token"; tokenId: string }` with the id required. `{ kind: "agent" }` stays the #166 internal-worker actor; a token never reaches `admit` as that kind, because `authenticateAgentToken` returns the ready-made token actor and surface code never builds one by hand. The new kind exists only in the `admit` request type (the actor field of the request in `admit.ts`), never in the shared actor that the workspace transaction and audit use; `admit` handles it before the branch that sends every non-person actor to the workspace level; the audit actor of a token-driven transaction is kind `agent` with the token id, so the audit table and its check constraint are unchanged.
- Rights ceiling in `admit` for an `agent_token` actor: the single statement of #166 also reads the token row and the owner's role from `workspace_members`. Order: tenant check (#166), unknown class, token id not a uuid, token missing or not visible, revoked (any non-null `revoked_at`) or expired = refuse `token_invalid`, owner not a member, or a membership newer than the token = refuse `not_a_member`, class scope not in token = refuse `scope`, owner's role check as for a person (viewer only `read`) = refuse `role`, then the workspace level and plan cap of #166.
- Membership age: a token counts only while its `created_at` is not before the owner's `workspace_members.created_at`. Removing a member and adding them back creates a new membership row, so their old tokens stay dead under the new role; nothing in the workspaces capability changes.
- Create `POST /settings/agent-tokens` `{ name, scopes, expiresInDays }`: member or admin (viewer gets 403). `name` trimmed, 1..80 chars; `scopes` a non-empty array of known scopes, deduplicated; `expiresInDays` integer 1..365, default 90. Answers 201 with the view plus `secret`.
- Revoke `DELETE /settings/agent-tokens/:id`: in one transaction, read the row (visible only to the owner or an admin under RLS; none = 404), then `update ... set revoked_at = now() where id = $1 and revoked_at is null`; 204 also on repeat, when the update touches 0 rows. Non-uuid id is 404 before any query; another workspace's token, or another member's token for a non-admin, is 404.
- List `GET /settings/agent-tokens`: the caller's own tokens, keyset on `(created_at, id)` newest first, limit 50, `next` cursor, malformed cursor 400 `invalid_cursor`. `AgentTokenView`: id, name, scopes, prefix, createdAt, expiresAt, revokedAt; never secret or hash.
- `authenticateAgentToken` hashes the bearer and calls a `security definer` function `agent_token_lookup(p_hash)` (the tenant is unknown before the lookup, as with `accept_invitation`). It returns token id, workspace, user and scopes only when not revoked, not expired and the owner is still a member. Result `ok`, `invalid` or `unavailable`; the caller answers 401 or 503 and never grants access on `unavailable`.
- Build edits only `admit.ts` in `decisions` (created by #166; hence the dependency); the table is read there, written only by `agent-surface`.
- Docs to update: see NOTES.md.

## Wiring

- Forms: the create form posts to `POST /settings/agent-tokens`; success shows the secret once with a copy button and adds the row, failure shows the field message (400) or "Try again" (503). Each revoke button calls `DELETE /settings/agent-tokens/:id`; success marks the row revoked, failure shows an error line. Styled with the elements and classes of the global stylesheet used by `ConnectionsPage`.
- API client: a client factory for the three routes in `apps/web/src/api.ts`, beside the connections client; `Root.tsx` takes it as an optional prop with a default instance, like `connections`, and passes it to the page.
- Navigation: an "Agent tokens" link to `/settings/agent-tokens` right after the "Connections" link in `apps/web/src/WorkspaceHeader.tsx`, shown to admins and members (viewers cannot create, like "Exclusions"); the route `/settings/agent-tokens` in `apps/web/src/Root.tsx`.

## Access

- Read: RLS lets a person actor see their own tokens, an admin actor every token of the workspace (needed to revoke), and a transaction whose actor is kind `agent` with a token id only that token (for `admit`). The list query also filters `user_id` = session user, so admins list only their own.
- Write: RLS lets a person insert only a row whose `user_id` is themselves while they are an admin or member of the workspace; only the owner or an admin can set `revoked_at`. Only `agent-surface` writes the table.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy, plus the actor conditions in Data model; `user_id = session user` in the list.
- Volume: a person has few tokens; pages of 50, never over 1000 rows.
- Access columns: `user_id`, `workspace_id`, `scopes`, `expires_at`, `token_hash`. The app role may update only `revoked_at`, so nobody can widen scopes, change owner or extend expiry.

## Data model

- `agent_tokens(id uuid pk, workspace_id uuid not null references workspaces on delete cascade, user_id uuid not null references users on delete cascade, name text check (name = btrim(name) and length(name) between 1 and 80), scopes text[] check (cardinality(scopes) > 0 and scopes <@ array['read','draft','write','send']), token_hash text not null unique, prefix text not null, created_at, expires_at not null check (expires_at > created_at), revoked_at)`, preceded by `-- owner: agent-surface`. Migration `NNNN_agent_tokens.sql` takes the next free number at build time.
- ENABLE and FORCE RLS; no delete policy (revoke keeps the row). With T = the tenant setting, A = `nullif(current_setting('app.actor_id', true), '')::uuid` and K = `current_setting('app.actor_kind', true)` (both set by the workspace transaction), the policies for `mycrm_app` are:
  - select: `workspace_id = T and ((K = 'person' and (user_id = A or ADMIN)) or (K = 'agent' and id = A))`;
  - insert with check: `workspace_id = T and K = 'person' and user_id = A` and a `workspace_members` row for `(workspace_id, user_id)` with role admin or member, like `sessions_insert` in `0003_sessions.sql`;
  - update using: `workspace_id = T and K = 'person' and (user_id = A or ADMIN) and revoked_at is null`; with check: the same owner condition and `revoked_at is not null and revoked_at <= now()`. A revoked token can therefore never be un-revoked or given a future revoke time; `admit` and `agent_token_lookup` treat any non-null `revoked_at` as revoked;
  - ADMIN is `exists (select 1 from public.workspace_members m where m.workspace_id = agent_tokens.workspace_id and m.user_id = A and m.role = 'admin')`. No tenant or no actor matches nothing. Grants: select, insert, `update (revoked_at)`. Audit trigger (ADR-0010; column names only, so no hash in the log); isolation-harness fixture. `agent_token_lookup` is `security definer`, `set search_path = ''` with schema-qualified names like `session_lookup`, executable by `mycrm_app` only; it joins `workspace_members` and applies the membership-age rule. Like `accept_invitation`, it works only while its owner bypasses RLS (hosting gate #30).
- Retention: rows stay with the workspace; revoked or expired rows are inert. Deleting the owner user cascades their tokens; nothing earned hangs on a token, and the audit log keeps the history. A person leaving the workspace disables their tokens through the member check, and rejoining does not revive them (membership age). Existing rows: none.

## Contracts

- Shared types: `AgentScope`, `AgentTokenView`; the actor of `admit` gains `{ kind: "agent_token"; tokenId: string }` (id required), signature unchanged; the shared actor kind used by audit is unchanged. `authenticateAgentToken` answers `ok` with workspace, user, scopes and that token actor, or `invalid` or `unavailable`. No extension or device API is touched.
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
- Optional token id on the `agent` actor: rejected; a caller that forgot the id would skip the scope and owner checks.
- Workspace-only policies with the owner and admin limits in routes: rejected; one route bug would expose every member's hashes or let anyone revoke.
- Revoking tokens from a trigger on member removal: rejected; it writes into this table from the workspaces capability's table, while the membership-age rule needs no write.

## Lead decisions

- Separate `agent_token` actor variant, returned by `authenticateAgentToken` (architect finding 2).
- Owner-or-admin select and update policies, self-only insert with a membership check (findings 1 and 3). An admin can see other members' token rows in SQL, never the secret; `token_hash` is an HMAC useless without `SESSION_SECRET` and stays out of every route view; the list route still shows only their own, and admin listing stays out of scope.
- A removed and re-added member's old tokens stay dead through the membership-age rule, not a removal trigger.

## ADR impact

Follows ADR-0005, ADR-0009 (only a hash is kept) and ADR-0010. Proposes ADR 0011 (agent tokens).
