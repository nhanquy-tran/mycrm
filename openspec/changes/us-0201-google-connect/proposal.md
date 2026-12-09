Story: US-0201
Feature: F-02
Implements #17
Depends on: #2, #3, #4, #10
Touches: onboarding, apps/api/src/capabilities/connections, packages/shared/src/index.ts, packages/shared/package.json, packages/db/migrations, apps/api/src/app.ts, apps/api/src/main.ts, .env.example

# Connect a Google mailbox and calendar

## Why

US-0201: an owner connects their Gmail mailbox and calendar in two clicks, so the CRM can start filling itself without an import. This change only connects and stores the grant safely; reading mail and events comes in later waves.

## What changes

- `GET /api/connections/google/start` (signed-in user): redirects to Google with scopes `openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly`, `access_type=offline`, `prompt=consent`, PKCE and a signed state cookie.
- `GET /api/connections/google/callback` at `${PUBLIC_URL}/api/connections/google/callback`: checks state, exchanges the code, checks both read-only scopes and the refresh token, and stores the refresh token encrypted. The access token is discarded.
- Migration `NNNN_mailbox_connections.sql`: table `mailbox_connections` (owner: connections), one Google connection per user per workspace, RLS forced.
- Secret helper `packages/shared/src/secrets/` (`encryptSecret`, `decryptSecret`), server-only subpath `@mycrm/shared/secrets` (not in the browser bundle): AES-256-GCM with a 32-byte key from `TOKEN_ENCRYPTION_KEY`, bound to associated data. #32 reuses it.
- Reconnecting replaces the stored token and revokes the old one at Google. `GET /api/connections` lists the user's connections without tokens; `DELETE /api/connections/google` revokes and deletes.
- The API checks `TOKEN_ENCRYPTION_KEY` at startup and refuses to start without a valid key; the routes are wired into the running API in `apps/api/src/main.ts`.
- `mailbox_connections` carries the ADR-0010 audit trigger (#10); every write names its actor.
- Proposed ADR (text in design.md, for the owner to add as ADR-0009): secrets at rest.

## Out of scope

- Mail and calendar sync, the 90-day backfill and capture (US-0202, F-03).
- Microsoft 365 (#18, on hold) and IMAP (US-0205).
- The web "Connect Google" button and connections page (follow-up once the web shell has a settings page; the callback redirects to `/settings/connections` with a result code).
- Rotation of `TOKEN_ENCRYPTION_KEY`; Google app verification.

## Impact

- New: `packages/db/migrations/NNNN_mailbox_connections.sql`, `apps/api/src/capabilities/connections/`, `packages/shared/src/secrets/`.
- Changed: `packages/shared/src/index.ts` (one `export *` line for `MailboxConnectionView`), `packages/shared/package.json` (`./secrets` export), `apps/api/src/app.ts` (mount routes), `apps/api/src/main.ts` (startup key check and one deps line), `.env.example` (`TOKEN_ENCRYPTION_KEY`).
