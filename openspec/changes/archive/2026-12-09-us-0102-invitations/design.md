# Design: invitations by email link

Builds on #2 (`workspaces`, `users`, `workspace_members` with roles `admin | member | viewer`, role `mycrm_app`, the workspace and app-role transaction helpers), #3 (Google start and callback, `sign_in_with_identity`, `user_identities`), #4 (`createSession`, signed values, session cookie) and the web shell #5 (whose pages for this come in #25), #7 (role middleware) and #8 (isolation harness).

## Decisions a builder could get wrong

- The link is `${PUBLIC_URL}/invite/<workspace_id>/<token>`. The token is 32 random bytes, base64url. Only `token_hash` = hex HMAC-SHA256(`SESSION_SECRET`, `"invite:" + token`) is stored, using the HMAC helper from #4 with its own label. The plain token appears only in the create response.
- Accepting is part of Google sign-in so the email check uses the verified email from the ID token, and it works for people who have no workspace yet. The accept page links to `/api/auth/google/start?invite=<workspace_id>.<token>`. Start validates the shape (uuid, base64url) and stores it in the signed, 10-minute `mycrm_oauth` cookie next to state and nonce; it is never logged and never put in the Google redirect.
- In the callback, after the ID token checks of #3 pass (including `email_verified`, so an unverified email still ends at `email_unverified` and never reaches the invitation), an invitation in the cookie replaces the call to `sign_in_with_identity` with `accept_invitation` (app-role transaction). Its result decides the workspace for `createSession`; failure codes redirect to `/sign-in?error=<code>` like #3's.
- `accept_invitation` is `security definer`, `set search_path = ''`, executable only by `mycrm_app`. In one transaction: lock the invitation row (`for update`); refuse unless it exists in that workspace with that hash, `accepted_at` and `revoked_at` are null and `expires_at > now()`; refuse unless `lower(p_email)` equals the invited email; find or create the user and identity exactly as `sign_in_with_identity` does (same advisory lock key) but never create a workspace; insert the membership with the invited role unless one exists (an existing member keeps their role); set `accepted_at` and `accepted_by`. It returns `user_id` and `workspace_id`, or raises with a code the callback maps.
- **Qualified columns.** The OUT columns `user_id` and `workspace_id` share names with columns of `invitations`, `workspace_members` and `user_identities`, so plpgsql would raise "column reference is ambiguous". The body starts with `#variable_conflict use_column` and qualifies every column with its table alias (`i.workspace_id`, `m.user_id`); it returns with `return query select v_user_id, v_workspace_id` from local variables.
- **Definer owner (until hosting gate #30).** `accept_invitation` reads and writes forced-RLS tables with no workspace set, so it works only while its owner, the migration login, is a superuser or has `bypassrls`, as for #3's `sign_in_with_identity` (`docs/platform-notes.md`).
- Unknown, used, revoked and expired invitations all map to `invite_invalid`, so the answer is not an oracle. A different email maps to `invite_email_mismatch` and leaves the invitation pending.
- Create, list and revoke run as `mycrm_app` in the admin's workspace context; `requireRole('admin')` from #7 guards them. Re-invite revokes the pending row for that email and inserts the new one in the same transaction.

## Data model

`packages/db/migrations/NNNN_invitations.sql` (NNNN: the next free number on main at build time; the pack's migration check requires it to be above main), `-- owner: workspaces` on the line before `create table`:

- `invitations`: `id uuid pk default gen_random_uuid()`, `workspace_id uuid not null references workspaces(id) on delete cascade`, `email text not null check (email = lower(btrim(email)) and email like '%_@_%')`, `role text not null check (role in ('admin','member','viewer'))`, `token_hash text not null unique`, `invited_by uuid references users(id) on delete set null`, `created_at timestamptz not null default now()`, `expires_at timestamptz not null default now() + interval '7 days'`, `accepted_at timestamptz`, `accepted_by uuid references users(id) on delete set null`, `revoked_at timestamptz`.
- Unique index `invitations_one_pending on (workspace_id, email) where accepted_at is null and revoked_at is null`.
- Enable and force RLS. Policies for `mycrm_app` with `<ctx>` = `nullif(current_setting('app.workspace_id', true), '')::uuid`: select `workspace_id = <ctx>`; insert with check `workspace_id = <ctx>`; update using and with check `workspace_id = <ctx>`.
- Grants to `mycrm_app`: `select, insert` and `update (revoked_at)`. No delete. `accepted_at` and `accepted_by` are written only by `accept_invitation`.
- Function `public.accept_invitation(p_workspace_id uuid, p_token_hash text, p_provider text, p_subject text, p_email text, p_name text) returns table (user_id uuid, workspace_id uuid)`; `revoke execute from public; grant execute to mycrm_app`.
- Deleting a user: `invited_by` and `accepted_by` become null (`on delete set null`), so the invitation history stays and a user who sent or accepted an invitation can still be deleted. The new member's `workspace_members` row cascades with the user as in #2; nothing earned is attached to an invitation. `invited_by` is set from the session on insert and is nullable only for this reason.
- Retention: rows stay for the workspace's life as the invitation history (they hold only an HMAC of a dead token); deleting a workspace cascades. Existing rows: none.

## Access

- Read: admins of the workspace through `GET /invitations`; RLS select policy limits rows to `app.workspace_id`.
- Write: admins create (insert) and revoke (update of `revoked_at`) under RLS; acceptance writes only through `accept_invitation`, which checks token, expiry, single use and email.
- Filter: `<ctx>` in every policy; the list also filters `accepted_at is null and revoked_at is null`.
- Volume: pending invitations are one per email; the list is capped at 200 rows, newest first.
- Access columns: `workspace_id`, `role`, `email` and `token_hash` decide access; the app role cannot update them (column grant is `revoked_at` only). The invitee's membership role is copied from the invitation inside the definer function.

## Contracts

- `POST /invitations` (browser `/api/invitations`) `{ email, role }` → 201 `{ id, email, role, expiresAt, link }`; 400 bad email or role; 403 non-admin; 409 concurrent duplicate; 503 store failure.
- `GET /invitations` → 200 `InvitationView[]` (`id, email, role, createdAt, expiresAt`), never token or hash.
- `DELETE /invitations/:id` → 204, or 404 if not pending in this workspace.
- `GET /auth/google/start?invite=<workspace_id>.<token>`: as #3, plus the invitation in the oauth cookie; a malformed value redirects to `/sign-in?error=invite_invalid`.
- Callback error codes added: `invite_invalid`, `invite_email_mismatch`. The sign-in page messages for them come in #25.
- `InvitationView` type in `packages/shared`; roles use `WorkspaceRole` from #4.

## Failure modes

- Database error on create, list or revoke: 503, nothing stored, no link shown.
- Database error in `accept_invitation` or `createSession`: `unavailable`, no session, transaction rolled back, invitation still pending.
- Two concurrent accepts of one link: the row lock lets one succeed; the other sees `accepted_at` set and gets `invite_invalid`.
- Two concurrent creates for one email: the partial unique index lets one commit; the other gets 409.
- Missing `SESSION_SECRET` or `PUBLIC_URL`: handled at start-up by #3 and #4.

## Alternatives

- Accept as a separate API call from a signed-in session: needs the invitee to have a workspace and session first, which fails for new people and in single-workspace mode (#9). Folding it into sign-in is simpler.
- Plain SHA-256 of the token: fine for random tokens, but the checklist asks for a keyed HMAC; reusing `SESSION_SECRET` with a label adds no secret.
- Sending mail: no mail service yet.

## ADR impact

- Follows ADR-0001 (plain SQL migration, our own auth), ADR-0003 (clean room), ADR-0005 (admin role check through #7) and ADR-0008.
- No new ADR: invitations store the email an admin typed and an HMAC, kept for the workspace's life.

## Changes to earlier code

- #3 `google.ts`: start reads the optional `invite` query and adds `invite` to the signed `mycrm_oauth` payload; the callback, at step 5, calls `accept_invitation` instead of `sign_in_with_identity` when the payload has `invite`, and maps `invite_invalid` and `invite_email_mismatch`. Every other step and every #3 test stays as it is.
- Web pages (Members page, accept page, sign-in messages) are #25, which depends on this change.
