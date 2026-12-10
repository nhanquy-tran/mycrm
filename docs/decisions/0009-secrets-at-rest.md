# ADR-0009: Secrets at rest

Status: accepted (lead, 2026-12-09; from the #17 spec)

## Decision
- Third-party credentials (OAuth refresh tokens, a workspace's own AI provider key) are stored only as AES-256-GCM ciphertext. The key comes from `TOKEN_ENCRYPTION_KEY` and never lives in the database.
- Associated data binds each ciphertext to its row's owner (workspace and user), so a value copied to another row fails to decrypt.
- Plain values exist only in memory for the call that needs them; they never appear in logs, errors, audit rows or the egress log.
- Disconnecting deletes the row after revoking the token at the provider.
- Key rotation: each ciphertext carries a key version prefix; a new key adds a version, and a re-encryption job moves old rows.
- One helper (`packages/shared/src/secrets/`) does all of this; no other code calls the cipher.

## Amendment (2026-12-10, lead, #298; accepted by the owner 2026-12-10)
HubSpot private app tokens cannot be revoked through HubSpot's API. Disconnecting a HubSpot connection deletes the row locally, answers `revokedAtProvider: false`, and tells the admin to deactivate the token in HubSpot. Providers with a revoke API still revoke before delete.
