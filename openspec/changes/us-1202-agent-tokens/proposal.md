Depends on: #166
Touches: agent-surface, apps/api/src/app.ts, apps/api/src/main.ts, apps/api/src/capabilities/decisions/admit.ts, packages/shared/src/index.ts, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/api.ts, packages/db/migrations, packages/db/src/isolation.db.test.ts, docs/decisions/README.md, docs/decisions/0011-agent-tokens.md, docs/platform-notes.md

Story: US-1202
Feature: F-12
Implements #191

# Agent tokens that carry my rights and chosen scopes

## Why

US-1202: a member wants a personal token for an agent, limited to the scopes they choose (read, draft, write, send), so the agent can never do more than they can. ADR-0005 puts token scopes inside the one admission function; #166 builds `admit` without them and leaves this item to add the check.

## What changes

- New capability `agent-surface` (`apps/api/src/capabilities/agent-surface`), first part: the token store only.
- Table `agent_tokens`: owner person, name, scopes, keyed-HMAC hash, expiry, revoked time. The secret is shown once.
- Routes `POST`, `GET` and `DELETE /settings/agent-tokens`, and `authenticateAgentToken`, which turns a bearer secret into workspace, person and scopes.
- `admit` accepts a separate token actor (id required) and checks token validity, the owner's current role and scope before the autonomy level.
- Settings page `AgentTokensPage` at `/settings/agent-tokens`: list, create (secret shown once), revoke; an "Agent tokens" link in the workspace header.
- Proposed ADR 0011.

## Out of scope

- Accepting the bearer on any route or on MCP: US-1201 and US-1204 call `authenticateAgentToken`.
- Admins listing other people's tokens; rotation; last-used tracking; rate limits.
- Recipient checks for external sends (SAF).
