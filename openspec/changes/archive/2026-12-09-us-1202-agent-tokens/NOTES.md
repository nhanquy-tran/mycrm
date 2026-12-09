# Docs to update

- `docs/decisions/README.md`: add `| [0011](0011-agent-tokens.md) | Agent tokens: shown once, keyed hash, capped by the owner | proposed |`.
- `docs/platform-notes.md`: add "Agent tokens are HMAC-hashed with SESSION_SECRET; rotating SESSION_SECRET invalidates all of them."
- `docs/platform-notes.md`: add "`agent_token_lookup` is a security-definer function like `session_lookup`: it works only while its owner bypasses RLS, until hosting gate #30 gives it its own owner role."

## Summary

- Migration `0036_agent_tokens.sql`: table, owner-or-admin RLS, column-limited update grant, audit trigger, `agent_token_lookup` with the membership-age rule.
- `agent-surface`: create, list, revoke routes (the cursor keeps microsecond precision as text) and `authenticateAgentToken` (HMAC label `agent-token`, key `SESSION_SECRET`); mounted in `app.ts` and `main.ts`.
- `decisions/admit.ts`: the `agent_token` actor is checked in the same statement: token_invalid, not_a_member, scope, role, then level.
- Web: `createAgentTokensApi`, `AgentTokensPage`, the `/settings/agent-tokens` route, the header link for admins and members.
- Verified by AGT-01 to AGT-09 (api route and database tests, web test) and the isolation fixture, against a migrated Postgres. `npm run check` (167 files, 749 tests) and `npm run build` pass.
- The test writer produced `admit-token.db.test.ts` and put AGT-01 in `tokens.db.test.ts`; the spec and `tasks.md` name those files (fixed in #262).
- Not run: `module-check.mjs` and `pack-gates.sh` needed approval that the sandbox did not give.

## Test concerns

- Isolation-harness fixture for `packages/db/src/isolation.db.test.ts` (not editable by the builder): table `agent_tokens`, a row in workspace A with `user_id` an A member, `scopes` `{read}`, `token_hash` and `prefix` any unique text, `expires_at` now + 1 day; the harness runs as a person actor who owns the row.
