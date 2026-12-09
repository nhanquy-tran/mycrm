Story: US-0102
Feature: F-01
Implements #6
Depends on: #2, #3, #4, #5, #7, #8
Touches: workspaces, packages/db/migrations, packages/db/src/isolation.db.test.ts, packages/shared/src/index.ts, apps/api/src/app.ts

# Invitations by email link with admin, member and viewer roles

## Why

An admin must bring teammates into the workspace without paying per person (US-0102). There is no mail sending service yet, so the admin copies an invite link and sends it themselves.

## What changes

- Migration `NNNN_invitations.sql` (NNNN: the next free number on main at build time): table `invitations` (owner: workspaces) with forced RLS, one pending invitation per email per workspace (partial unique index), and the security-definer function `accept_invitation` that checks and uses an invitation in one step.
- An admin creates an invitation for an email and a role (`admin`, `member` or `viewer`). The API returns the link once; only a keyed HMAC of the token is stored. The link expires after 7 days and works once. Re-inviting an email revokes its earlier link; an admin can revoke a pending invitation.
- Accepting goes through Google sign-in (#3): the invite link (its page comes in #25) sends the person to sign-in with the invitation attached; the callback checks the token, expiry, single use and that the verified Google email matches the invited email, then adds the membership and signs the person into that workspace.
- An `invitations` fixture for the isolation harness (#8).

## Out of scope

- Web pages: the Members page with the invite form, the accept page and the sign-in messages (#25).
- Sending mail (a later item once a mail service exists).
- Changing or removing an existing member's role; listing members.
- Domain-wide auto-join; Microsoft sign-in (#18).

## Impact

- `packages/db/migrations/NNNN_invitations.sql` (next free number on main at build time)
- `apps/api/src/capabilities/workspaces/` (invitation routes, token HMAC; `google.ts` start and callback from #3 take the invitation)
- `packages/shared/src/index.ts` (`InvitationView`)
- `packages/db/src/isolation.db.test.ts` (the `invitations` fixture for #8's harness)
