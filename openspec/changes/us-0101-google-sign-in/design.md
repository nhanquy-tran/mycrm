## Context

#2 gives the tenancy tables, role `mycrm_app` and the transaction helpers (workspace context, and app-role context without a workspace). #4 gives `createSession`, `signValue`, `verifySignedValue`, the session cookie and its config. nginx and the Vite proxy strip `/api`: Google redirects the browser to `${PUBLIC_URL}/api/auth/google/callback`, Hono serves `/auth/google/callback`.

## Decisions

- **Endpoints are fixed** (no discovery call): authorize `https://accounts.google.com/o/oauth2/v2/auth`, token `https://oauth2.googleapis.com/token`, keys `https://www.googleapis.com/oauth2/v3/certs`. Scope `openid email profile`; no refresh token is requested; the access token is discarded.
- **Start** (`GET /auth/google/start`): creates `state` and `nonce` (16 random bytes each, base64url) and a PKCE `code_verifier` (32 random bytes, base64url); `code_challenge` = base64url SHA-256 of the verifier, method `S256`. Sets cookie `mycrm_oauth` = `signValue(base64url(JSON { state, nonce, verifier, exp }))`, HttpOnly, `SameSite=Lax` (the callback is a top-level GET from Google), `Path=/`, `Max-Age=600`, Secure as for the session cookie. Redirects 302 to the authorize URL with `response_type=code`, `client_id`, `redirect_uri=${PUBLIC_URL}/api/auth/google/callback`, `scope`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`, `prompt=select_account`.
- **Callback** (`GET /auth/google/callback`) in this order, stopping at the first failure; every response clears `mycrm_oauth`:
  1. `error` query parameter present → `cancelled`.
  2. Cookie missing, signature bad, `exp` past, `code` missing, or `state` not equal (timing-safe) → `invalid_request`. No call to Google.
  3. POST the token endpoint (form: `code`, `client_id`, `client_secret`, `redirect_uri`, `grant_type=authorization_code`, `code_verifier`), 10 s timeout. Network error, timeout, non-2xx or no `id_token` → `provider_error`.
  4. `verifyGoogleIdToken(idToken, { clientId, nonce, keys })` with `jose`: algorithm `RS256` only, issuer `https://accounts.google.com` or `accounts.google.com`, audience = client id, `exp` checked with 60 s tolerance, then `nonce` equal to the cookie's, `sub` a non-empty string, `email` a string. Any failure → `invalid_token`; a key-set fetch failure → `provider_error`. `email_verified !== true` → `email_unverified`.
  5. App-role transaction: `select * from sign_in_with_identity('google', sub, email, name)` → `{ user_id, workspace_id }`.
  6. Workspace-context transaction for that workspace: if the request carries a valid `mycrm_session` cookie for a session in this workspace, set its `revoked_at`; then `createSession`. Database error in 5 or 6 → `unavailable`.
  7. Set `mycrm_session`, redirect 302 to `${PUBLIC_URL}/`.
  Failures redirect 302 to `${PUBLIC_URL}/sign-in?error=<code>` and set no session cookie.
- **Logging:** only the error code and the Google HTTP status. Never the code, tokens, ID token, email or name.
- **Config:** `loadGoogleConfig(env)` returns `{ clientId, clientSecret, publicUrl }` or null when any of `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_URL` is empty. With null, `main.ts` starts and logs that Google sign-in is off; both Google routes answer 503 `{ "error": "sign_in_unavailable" }`.
- **Testability:** createApp deps take `google: { config, fetch, keys }` so tests inject a fake token endpoint and a local key set built from a key pair generated in the test (`jose`); no test reaches Google.
- Two transactions (steps 5 and 6) are accepted: if step 6 fails, the user and workspace exist and the next sign-in reuses them.

## Data model

Migration `packages/db/migrations/NNNN_google_identities.sql` (next free number on main at build time) (owner capability `workspaces`).

`user_identities`, preceded by `-- factory: no-tenant an identity belongs to a user, who can be in several workspaces; only the definer function reads or writes it` and `-- owner: workspaces`:
`provider text not null check (provider in ('google'))`, `subject text not null check (char_length(subject) between 1 and 255)`, `user_id uuid not null references users(id) on delete cascade`, `email text not null`, `created_at timestamptz not null default now()`, `primary key (provider, subject)`; index on `user_id`. Enable and force RLS; one select policy (defence in depth): `exists (select 1 from public.workspace_members m where m.user_id = user_identities.user_id and m.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)`. No grants to `mycrm_app`.

Unique index `users_email_lower_key on public.users (lower(email))`, in the same migration. `users` holds only test rows today, and every test seeds a random email (`<uuid>@t.test`), so the index builds without a clash. A first sign-in whose email already belongs to another user (a second Google subject for the same address) hits the index; the function's transaction rolls back and the callback answers `unavailable`, so no second user is created for one email. Linking such identities is a later item.

Function `public.sign_in_with_identity(p_provider text, p_subject text, p_email text, p_name text) returns table (user_id uuid, workspace_id uuid)`, `language plpgsql security definer set search_path = ''`, all names schema-qualified. The body starts with `#variable_conflict use_column`: the OUT columns `user_id` and `workspace_id` share names with table columns, and without it plpgsql raises "column reference is ambiguous". Table columns are also qualified with their table alias.
1. `perform pg_advisory_xact_lock(hashtextextended('identity:' || p_provider || ':' || p_subject, 0))`.
2. Identity exists → its user; workspace = that user's earliest membership (`order by created_at, workspace_id limit 1`); if the user has no membership left, create a workspace and an `admin` membership.
3. Otherwise insert the user (`email`, `display_name` = trimmed name, at most 200 characters, or null when the trimmed name is null or empty), the identity, a workspace named `<display name, or the email local part when the trimmed name is empty>'s workspace` (cut to 100 characters) and an `admin` membership.
`revoke execute ... from public; grant execute ... to mycrm_app`.

**Definer owner (until hosting gate #30).** `user_identities`, `users`, `workspaces` and `workspace_members` have forced RLS and no insert policy, so `sign_in_with_identity` can read and write them only because its owner, the migration login, is a superuser today (forced RLS applies to the table owner; a superuser or a `bypassrls` role is exempt). Do not move the migrations to a non-superuser owner before hosting gate #30 gives the definer functions an owner with `bypassrls` or explicit policies (`docs/platform-notes.md`).

Existing rows: none. Retention: identities live as long as their user (cascade on user delete); no delete path ships here. Stored personal data is the Google subject, email and display name, the minimum to sign in.

## Access

- Read: nobody through `mycrm_app` (no grant); the select policy limits any future grant to identities of members of the context workspace.
- Write: only `sign_in_with_identity` (security definer, owner rights) creates users, identities, workspaces and the first `admin` membership; `mycrm_app` may only execute it.
- Filter: the function looks up exactly one identity by primary key `(provider, subject)`.
- Volume: single-row lookups and inserts; no list reads.
- Access columns: `user_identities.user_id` and the membership `role`; the app role cannot write either, and the function always creates the first membership as `admin` of a new workspace, never of an existing one.

## Contracts

- `GET /auth/google/start` → 302 to Google, or 503 `{ "error": "sign_in_unavailable" }`.
- `GET /auth/google/callback` → 302 to `${PUBLIC_URL}/` with `mycrm_session` set, or 302 to `${PUBLIC_URL}/sign-in?error=<code>` with code one of `cancelled`, `invalid_request`, `provider_error`, `invalid_token`, `email_unverified`, `unavailable`. The web shell (#5) maps these codes to messages.
- Capability index adds `verifyGoogleIdToken` and `loadGoogleConfig`; no shared-package change.

## Failure modes

- Google token endpoint down, slow (over 10 s) or answering an error: `provider_error`, no session.
- Google key set unreachable: `provider_error`; keys are cached by `jose` between calls.
- Forged, replayed or mismatched callback (state, nonce, audience, issuer, expiry, signature): `invalid_request` or `invalid_token`, no session.
- Database down during sign-in or session creation: `unavailable`, no session cookie; no partial rows because each step is one transaction.
- Two first sign-ins at once for one Google account: the advisory lock and the identity primary key give one user and one workspace.
- A first sign-in with an email that another user already has: the unique index on `lower(email)` refuses it, the transaction rolls back, `unavailable`.
- Config missing: routes answer 503; the rest of the API runs.

## Alternatives

- **Verify the ID token by hand with `node:crypto`:** no dependency, but JWT checks (algorithm confusion, key rotation, claim edge cases) are a known source of auth bugs. `jose` is small, has no dependencies and is widely reviewed. Chosen: `jose`.
- **Full OIDC client library:** handles discovery and PKCE too, but is larger than the four calls we need.
- **Skip signature checks because the token comes from Google over TLS** (allowed by OIDC for the back channel): weaker against a misconfigured proxy and against the issue's instruction to verify the ID token. Rejected.
- **Create the user and workspace in application code with two inserts:** needs insert grants for `mycrm_app` on tenancy tables and a separate race guard. Rejected for the definer function.

## ADR impact

Follows ADR-0001 (our own auth on Postgres), ADR-0003 (clean room: from the feature map and Google's public OIDC documentation only) and ADR-0008. Adds the library `jose`; no new or changed ADR.
