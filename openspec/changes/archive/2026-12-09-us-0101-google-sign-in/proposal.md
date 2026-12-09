Depends on: #2, #4
Touches: workspaces, packages/db/migrations, apps/api/src/app.ts, apps/api/src/main.ts, apps/api/package.json, docker-compose.yml
Story: US-0101
Feature: F-01
Implements #3

## Why

An owner signs up with Google and gets their own workspace (US-0101). Sign-in is the front door of a multi-company product, so it must follow OpenID Connect strictly (PKCE, state, nonce, verified ID token) and fail closed. Microsoft sign-in is on hold (#18).

## What Changes

- Migration `NNNN_google_identities.sql` (next free number on main at build time): a `user_identities` table (provider and subject per user, forced RLS) and the security-definer function `sign_in_with_identity` that finds or creates the user, their workspace and an `admin` membership, safely under concurrency.
- In `apps/api/src/capabilities/workspaces/`: `GET /auth/google/start` and `GET /auth/google/callback` (browser paths `/api/auth/...`), `verifyGoogleIdToken`, and `loadGoogleConfig` reading `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `PUBLIC_URL`.
- The callback ends with `createSession` from #4, sets the session cookie and redirects to the app; every failure redirects to `/sign-in?error=<code>` without a session.
- New dependency `jose` for ID token signature checks (see design, Alternatives).

## Capabilities

### New Capabilities
- `workspaces`: adds Google sign-in to the capability started by #2.

## Out of scope

- Microsoft sign-in (#18, on hold); IMAP or password sign-in.
- Mailbox and calendar scopes (F-02 connects the mailbox separately; sign-in asks only `openid email profile`).
- Joining an existing workspace by invitation (US-0102); choosing between several workspaces at sign-in.
- Updating a returning user's email or name from Google.
- The sign-in page itself (#5).

## Impact

- New: `packages/db/migrations/`NNNN_google_identities.sql` (next free number on main at build time); `apps/api/src/capabilities/workspaces/google.ts` and tests.
- Changed: `apps/api/src/app.ts` (Google deps), `apps/api/src/main.ts` (loads Google config), `apps/api/package.json` (`jose`), `docker-compose.yml` (Google client id and secret passed to the api).
- Redirect URL is exactly `${PUBLIC_URL}/api/auth/google/callback` (docs/setup/oauth.md); no Google console change.
