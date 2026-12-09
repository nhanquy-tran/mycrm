# Notes: us-1602-hubspot-connection

## Docs to update
- `docs/platform-notes.md`: add "HubSpot token info is `POST /oauth/v2/private-apps/get/access-token-info`; a write scope is any scope ending `.write` or equal to `crm.import` (#298)."
- `docs/decisions/0009-secrets-at-rest.md`: amend per design (private app tokens cannot be revoked via API; disconnect deletes locally, `revokedAtProvider: false`).

## Summary
Migration `0045_hubspot_connections.sql` (RLS, column grants, audit trigger). `connections/hubspot.ts` adds `HubspotClient`, `verifyHubspotToken`, `hubspotRoutes` (PUT/GET/DELETE `/connections/hubspot`) and `readHubspotToken` (fails closed, marks undecryptable rows `error`). Mounted in `routes.ts`, exported from `index.ts`.
Verified by `hubspot.test.ts` (IMP-57, 59 to 62, 66; stubbed fetch, fake pool) and `hubspot.db.test.ts` plus the isolation harness (IMP-58, 63 to 65; real Postgres). All pass.
