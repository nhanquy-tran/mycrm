# agent-surface Specification

## Purpose
The agent-surface capability lets agents and assistants act in a workspace; its first part holds personal agent tokens that carry the owner's rights and chosen scopes.

## Requirements

### Requirement: AGT-01 A member creates a token with chosen scopes, shown once
`POST /settings/agent-tokens` SHALL create a token for the session user from `{ name, scopes, expiresInDays }` and answer 201 with the view and the secret once; the database MUST hold only a keyed HMAC hash and a 12-character prefix.

#### Scenario: AGT-01 a created token is returned once and stored hashed
- **GIVEN** a member
- **WHEN** the member creates a token named "claude" with scopes read and draft, then lists tokens
- **THEN** the create answer has `secret` starting `mcrm_at_`, the stored hash differs from the secret and from its plain sha256, and the list has the token without `secret` or hash (test: `apps/api/src/capabilities/agent-surface/tokens.db.test.ts`)

### Requirement: AGT-02 Invalid token requests are refused
The create route MUST answer 400 `invalid_request` for a malformed body, a name empty or over 80 characters after trimming, empty or unknown scopes, or `expiresInDays` outside 1..365, 401 without a session, 403 for a viewer and 503 on a database failure, writing nothing.

#### Scenario: AGT-02 bad requests write nothing
- **GIVEN** a member, a viewer, a caller with no session and a failing database
- **WHEN** each sends its request: `{}`, scopes `[]`, scopes `["root"]`, `expiresInDays` 0 and a valid body
- **THEN** the member's bad bodies get 400, the viewer 403, no session 401, the failing database 503, and no row exists (test: `apps/api/src/capabilities/agent-surface/tokens.test.ts`)

### Requirement: AGT-03 Listing is paged and own tokens only
`GET /settings/agent-tokens` SHALL return the session user's tokens newest first in pages of at most 50 by keyset on `(created_at, id)`, and MUST answer 400 `invalid_cursor` for a malformed cursor.

#### Scenario: AGT-03 a member sees only their own tokens in pages
- **GIVEN** two members, one with 51 tokens
- **WHEN** the first member lists, follows `next`, and sends cursor `zzz`
- **THEN** the pages hold 50 and 1 tokens without gaps or repeats, the second member sees none of them and the bad cursor gets 400 (test: `apps/api/src/capabilities/agent-surface/tokens.db.test.ts`)

### Requirement: AGT-04 The owner or an admin revokes, repeatably
`DELETE /settings/agent-tokens/:id` SHALL set `revoked_at` once with a `revoked_at is null` guard and answer 204 also on repeat; a non-uuid id MUST answer 404 before any query, and another workspace's token, or another member's token for a non-admin, 404.

#### Scenario: AGT-04 revoke is guarded and scoped
- **GIVEN** a token of member A, member B, an admin and another workspace
- **WHEN** B, the other workspace, then A, A again with the same id, then the admin on a fresh token, and an id `abc` are sent
- **THEN** B and the other workspace get 404 and the token stays valid, A gets 204 and the first `revoked_at` is kept on repeat, the admin gets 204, and `abc` gets 404 with no query run (test: `apps/api/src/capabilities/agent-surface/tokens.db.test.ts`)

### Requirement: AGT-05 A bearer secret resolves to workspace, owner and scopes, or fails closed
`authenticateAgentToken` SHALL return the workspace, user, scopes and the `admit` actor `{ kind: "agent_token", tokenId }` only for a secret whose token is not revoked, not expired and whose owner is still a member with a membership no newer than the token, and MUST return `invalid` for any other secret and `unavailable` on a database failure, never access.

#### Scenario: AGT-05 only a live token authenticates
- **GIVEN** a live token, a revoked one, an expired one, one whose owner left the workspace, one whose owner was removed and added back, and a database that throws
- **WHEN** each secret, and a random string, are authenticated
- **THEN** only the live token returns `ok` with its scopes and an actor of kind `agent_token` with its id, the others and the random string `invalid`, and the failing database `unavailable` (test: `apps/api/src/capabilities/agent-surface/authenticate.db.test.ts`)

### Requirement: AGT-06 Admission checks the token's scope
`admit` for an actor of kind `agent_token`, whose `tokenId` is required, MUST refuse `token_invalid` for a token id that is unknown or not visible to the transaction actor, MUST refuse `scope` when the token lacks the scope of the class (`read` needs read, `internal_write` draft, `record_create`, `merge` and `stage_move` write, `external_send` send) and always for `delete` and `settings`; a token with the scope gets the workspace level of ADR-0005, so `external_send` with send is still propose.

#### Scenario: AGT-06 scopes gate the classes
- **GIVEN** tokens with only read, only draft, only write and only send, owned by an admin, each admitted in a transaction whose actor is kind `agent` with that token's id
- **WHEN** `admit` runs each for `read`, `internal_write`, `merge`, `external_send` and `delete`, then runs an `agent_token` actor with a random uuid, and the read token under a transaction actor with another id
- **THEN** each token gets its level's answer only for its own class, refuse `scope` for the others, `delete` is refused for all, `external_send` with send is propose, and the random id and the mismatched transaction actor get refuse `token_invalid` (test: `apps/api/src/capabilities/decisions/admit-token.db.test.ts`)

### Requirement: AGT-07 A token never exceeds its owner
`admit` SHALL read the owner's role and the token's revocation and expiry in the same statement and tenant as the level, and MUST refuse `token_invalid` for a missing, revoked or expired token, `not_a_member` for an owner no longer in the workspace and `role` where the owner's role would be refused (a viewer's token only for `read`), never running on a stale role.

#### Scenario: AGT-07 owner role and token state apply at once
- **GIVEN** a token with all scopes owned by an admin
- **WHEN** `admit` runs for `merge` before and after the owner is demoted to viewer, after the owner is removed, after revoke, with an expired token, and with an unknown token id
- **THEN** the answers are propose, refuse `role`, refuse `not_a_member`, refuse `token_invalid`, refuse `token_invalid` and refuse `token_invalid` (test: `apps/api/src/capabilities/decisions/admit-token.db.test.ts`)

### Requirement: AGT-08 Tokens are isolated, owner-bound and immutable
Rows of `agent_tokens` SHALL be visible and writable only inside their workspace and only to their owner or a workspace admin; a person MUST be able to insert only a row owned by themselves while an admin or member; with no workspace set a query MUST see nothing, and the app role MUST NOT update any column but `revoked_at`, nor clear or change it once set.

#### Scenario: AGT-08 another workspace sees nothing and scopes cannot be widened
- **GIVEN** workspaces A and B, a token of member M1 in A, a second member M2 and an admin in A
- **WHEN** a query runs as B, with no tenant, as B inserting with A's id, as M2 inserting a row with M1's `user_id`, as M2 selecting and setting `revoked_at` on M1's token, as the admin selecting it, as M1 updating `scopes` and `user_id`, and as M1 setting `revoked_at = null` on a revoked token of theirs
- **THEN** B and the unset query see no rows, both inserts fail with `42501`, M2 sees no row and updates none, the admin sees the row, both column updates fail with a permission error, and the un-revoke matches no row (test: `apps/api/src/capabilities/agent-surface/tokens.db.test.ts`)

### Requirement: AGT-09 The settings page creates and revokes tokens
`AgentTokensPage` SHALL list the person's tokens, create one with chosen scopes showing the secret once, and revoke one, showing an error line when a call fails; the workspace header SHALL link to it for admins and members.

#### Scenario: AGT-09 create shows the secret once and revoke marks the row
- **GIVEN** the page with a working API, then a failing one
- **WHEN** a member ticks read and write, creates a token, reloads the list and clicks revoke, and the API then fails
- **THEN** the secret shows after create and not after reload, the row shows revoked, a failing call shows an error line, and `WorkspaceHeader` shows an "Agent tokens" link to `/settings/agent-tokens` for a member and none for a viewer (test: `apps/web/src/AgentTokensPage.test.tsx`)
