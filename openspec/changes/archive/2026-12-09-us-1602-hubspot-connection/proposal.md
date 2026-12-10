Depends on: none
Touches: import, packages/db/migrations, apps/api/src/capabilities/connections/routes.ts, apps/api/src/capabilities/connections/types.ts, apps/api/src/capabilities/connections/index.ts

# HubSpot connection: a read-only private app token, encrypted at rest

Story: US-1602 (F-16). Implements #298. Requirement IDs IMP-57..66.

## Why

An admin can try mycrm beside HubSpot. This change only connects and stores the token safely; reading HubSpot data comes in a later item.

## What changes

- `PUT /api/connections/hubspot` (admin): body `{ token }`. The API checks the token with HubSpot's token-info endpoint, refuses it if it carries a write scope, and stores it as AES-256-GCM ciphertext (ADR-0009). The token is never returned.
- `GET /api/connections/hubspot` (any member): connected or not, hub id, scopes, status, connected date.
- `DELETE /api/connections/hubspot?confirm=true` (admin): deletes the stored token; sync reads the token only through `readHubspotToken`, so no row means no sync.
- `hubspotRoutes` is mounted by `connectionRoutes`; `HubspotClient` is the one injectable HTTP client (`ConnectionDeps.hubspot.fetch`, default global `fetch`).
- Migration `NNNN_hubspot_connections.sql`: table `hubspot_connections` (owner: connections), one per workspace.

## Out of scope

- Reading or syncing HubSpot data, CSV import (US-1601), the web connect form (#300 uses this API).
- OAuth app install; token rotation job.
- Revoking a private app token at HubSpot: HubSpot has no API for it (see design).
