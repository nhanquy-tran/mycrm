## 1. Tests first

- [ ] 1.1 Write `apps/api/src/capabilities/workspaces/google.test.ts` (unit; fake token endpoint via injected `fetch`, local key set from a key pair generated with `jose`; fake pool where no database is needed): `WSP-10 start redirects to Google with S256 code challenge, state and nonce and sets a signed transient cookie`, `WSP-11 start answers 503 when Google sign-in is not configured`, `WSP-12 a callback with a wrong state or a missing, tampered or expired transient cookie is rejected without a token exchange`, `WSP-12 a callback with an error from Google redirects to sign-in as cancelled`, `WSP-13 an ID token with the wrong audience, issuer, nonce, signer or an expired time is rejected`, `WSP-14 an unverified Google email is rejected`, `WSP-19 a Google or database failure redirects to the sign-in page with an error and sets no session`.
- [ ] 1.2 Write `apps/api/src/capabilities/workspaces/sign-in-db.test.ts` (real Postgres from `DATABASE_URL`, same skip rule and seeding as #2's `rls.test.ts`): `WSP-15 first sign-in creates the user, a workspace and an admin membership`, `WSP-15 the app role cannot read or write identities`, `WSP-16 a returning user signs in to their existing workspace without a new one`, `WSP-17 two concurrent first sign-ins for one Google account create one user and one workspace`, `WSP-18 a successful callback sets a session cookie and redirects to the app`.

## 2. Database

- [ ] 2.1 Add `packages/db/migrations/`NNNN_google_identities.sql` (next free number on main at build time): `user_identities`, forced RLS, policy, the unique index on `lower(users.email)`, and `sign_in_with_identity` with `#variable_conflict use_column`, the empty-name fallback and its grants (design, Data model). Check it with `node .factory/core/packs/node-postgres/rls-check.mjs packages/db/migrations`.

## 3. API

- [ ] 3.1 Add `jose` to `apps/api/package.json` dependencies.
- [ ] 3.2 Add `apps/api/src/capabilities/workspaces/google.ts`: `loadGoogleConfig`, `verifyGoogleIdToken`, the start and callback routes (design, Decisions); export from `index.ts`.
- [ ] 3.3 Pass `google: { config, fetch, keys }` through `apps/api/src/app.ts`; in `apps/api/src/main.ts` load the config and Google's remote key set, and log when sign-in is off.
- [ ] 3.4 In `docker-compose.yml` pass `GOOGLE_CLIENT_ID: ${GOOGLE_CLIENT_ID:-}` and `GOOGLE_CLIENT_SECRET: ${GOOGLE_CLIENT_SECRET:-}` to the `api` service (empty keeps sign-in off, WSP-11).

## 4. Finish

- [ ] 4.1 Run `npm run check` and `npm run build`; fix every failure.
