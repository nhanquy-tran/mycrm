# ADR-0011: Agent tokens

Status: accepted (owner, 2026-12-10; proposed by the spec writer, #191)

## Decision
- A member creates personal agent tokens with scopes `read`, `draft`, `write`, `send` and an expiry (1 to 365 days, default 90). The secret is shown once; only a keyed HMAC-SHA256 hash (key `SESSION_SECRET`, label `agent-token`) and a 12-character prefix are stored.
- A token never exceeds its owner: admission reads the owner's current role, the token's scopes, revocation and expiry in the same statement as the autonomy level. A token can never delete or change settings.
- Revoking keeps the row for audit; scopes, owner and expiry cannot change after creation. Rows go with the workspace or the owner.
- Rotating `SESSION_SECRET` invalidates every token.
