# Notes: us-0101-google-sign-in

## Summary

- `packages/db/migrations/0004_google_identities.sql`: `user_identities` (forced RLS, select policy, no grants), unique index `users_email_lower_key`, and `sign_in_with_identity` (security definer, advisory lock, `#variable_conflict use_column`, empty-name fallback).
- `apps/api/src/capabilities/workspaces/google.ts`: `loadGoogleConfig`, `verifyGoogleIdToken` (jose, RS256, issuer, audience, 60 s tolerance, nonce, sub, email), `/auth/google/start` and `/auth/google/callback`. Wired through `app.ts` and `main.ts` (remote Google key set; logs when sign-in is off). `docker-compose.yml` passes the Google client id and secret.
- `jose` was already in `apps/api/package.json`; `package-lock.json` updated by `npm install`.

## Verification

- WSP-10 to WSP-14 and WSP-19: `google.test.ts` (fake token endpoint, local key set).
- WSP-15 to WSP-18: `sign-in-db.test.ts` against the real Postgres (migration applied with `npm run db:migrate`).
- `npm run check` and `npm run build` pass (66 tests).
- Not run: `module-check.mjs` and `rls-check.mjs` needed approval in this environment; the migration follows the waiver and owner comment rules.

## Test concerns

None.

## Docs to update

- `docs/platform-notes.md`: none beyond the existing definer-owner note.
