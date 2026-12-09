# Notes: us-1602-hubspot-connection

## Docs to update
- `docs/decisions/0009-secrets-at-rest.md`: add under Decision: "HubSpot private app tokens cannot be revoked through an API; disconnect deletes the token and tells the admin to deactivate it in HubSpot."
- `docs/platform-notes.md`: add "HubSpot token info is `POST /oauth/v2/private-apps/get/access-token-info`; a write scope is any scope ending `.write` or equal to `crm.import` (#298)."
