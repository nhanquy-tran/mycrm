# Docs to update

- `docs/decisions/README.md`: add `| [0011](0011-agent-tokens.md) | Agent tokens: shown once, keyed hash, capped by the owner | proposed |`.
- `docs/platform-notes.md`: add "Agent tokens are HMAC-hashed with SESSION_SECRET; rotating SESSION_SECRET invalidates all of them."
- `docs/platform-notes.md`: add "`agent_token_lookup` is a security-definer function like `session_lookup`: it works only while its owner bypasses RLS, until hosting gate #30 gives it its own owner role."
