# Design

## Decisions
- Token check: `POST https://api.hubapi.com/oauth/v2/private-apps/get/access-token-info` with `{ "tokenKey": <token> }`; the answer carries `hubId` and `scopes`. All calls go through `HubspotClient` (a thin wrapper over the injected `fetch`, 5 s timeout); tests stub it and never touch the network.
- A write scope is any scope ending `.write` or equal to `crm.import`. The token must carry at least one `.read` scope, else 400 `hubspot_invalid_token`. Any write scope answers 400 `hubspot_write_scope` and nothing is stored.
- Order: role check, body check, HubSpot call, encrypt, store. The key is `TOKEN_ENCRYPTION_KEY` (already required at startup); AAD is `hubspot-token:<workspaceId>`, so a copied value fails to decrypt.
- The token never appears in a response, log line, error, audit row, the AI router or the web bundle. Routes log only fixed error codes. The token is trimmed; length 1..512 with no inner whitespace, else 400.
- Reconnect (same workspace): `insert ... on conflict (workspace_id) do update` replaces ciphertext, hub id and scopes, status `active`. The old token is superseded by being overwritten. HubSpot offers no revoke API for private app tokens, so ADR-0009's "revoke at the provider" cannot happen; the disconnect response says `revokedAtProvider: false` and the admin must deactivate the token in HubSpot. Docs to update in NOTES.md.
- Disconnect deletes the row only. Nothing is derived from the token yet; records a later sync imports are kept and are the sync item's concern.
- `readHubspotToken(deps, workspaceId)` decrypts; a missing row throws; an undecryptable row is marked `error` and throws (fail closed).

## Wiring
Forms: None. API only; the web form is a later item.
Navigation: None.

## Data model
`hubspot_connections` (owner: connections): `id uuid pk`, `workspace_id uuid not null` (references workspaces, on delete cascade), `hub_id text not null`, `scopes text[] not null`, `token_ciphertext text not null check (~ '^v[0-9]+\.')`, `status text not null default 'active' check in ('active','error')`, `connected_by uuid not null` (references users), `connected_at`, `updated_at`; `unique (workspace_id)`. ENABLE and FORCE RLS; four policies for `mycrm_app` on `workspace_id = app.workspace_id`; grants: select, insert, delete; update limited to `hub_id, scopes, token_ciphertext, status, updated_at`. Audit trigger (ADR-0010). Isolation-harness fixture entry (test side). Retention: the row lives until disconnect or workspace deletion. No existing rows.

## Access
Read: any workspace member, only the non-secret view; the ciphertext is read only by `readHubspotToken`; policy `workspace_id = app.workspace_id`.
Write: admin only (`requireRole('admin')`); insert, update and delete under the same policy.
Filter: `where workspace_id = $1` plus RLS.
Volume: at most one row per workspace.
Access columns: `workspace_id` and `connected_by` are not in the update grant; the API sets them from the session.

## HTTP answers
401 no session; 403 non-admin on PUT and DELETE; 400 `invalid_body` (missing, non-string or malformed token); 400 `hubspot_invalid_token` (HubSpot answers 401 or 403, or no read scope); 400 `hubspot_write_scope`; 400 `confirmation_required`; 404 `not_connected`; 503 `hubspot_unavailable` (HubSpot 5xx, timeout, network, unreadable answer); 503 `unavailable` (database or cipher failure). Nothing is stored on any non-2xx.

## Contracts
A `HubspotConnectionView` (`connected`, `hubId`, `scopes`, `status`, `connectedAt`) lives in the route file only; no shared type and no web change.

## Failure modes
HubSpot failure and database failure both fail closed (nothing stored, old token kept on a failed reconnect). A concurrent double PUT ends with one row via the unique key.

## Alternatives
Storing the token in workspace settings: rejected, it would put a secret beside plain settings and break the column grants. OAuth install: heavier, out of scope.

## ADR impact
Follows ADR-0009 and ADR-0010; no new ADR. The revoke gap above is noted for the lead.
