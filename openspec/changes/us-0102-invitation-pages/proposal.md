Story: US-0102
Feature: F-01
Implements #25
Depends on: #6, #5
Touches: workspaces, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/SignInPage.tsx, apps/web/src/api.ts, apps/web/src/MembersPage.tsx, apps/web/src/AcceptInvitePage.tsx

# Invitation pages: Members page with the invite form and the accept page

## Why

#6 adds invitations to the database and API. Admins need a page to create and copy invite links, and invitees need a page that starts sign-in with the invitation attached (US-0102).

## What changes

- A Members page (`/members`): admins invite by email and role, copy the link once, see pending invitations and revoke them. Members and viewers see a short notice and no form. The header shows a Members link to admins only.
- An accept page (`/invite/:workspaceId/:token`) that works signed out and links to Google sign-in with the invitation attached.
- The sign-in page explains the `invite_invalid` and `invite_email_mismatch` errors from #6.
- `createInvitation`, `listInvitations` and `revokeInvitation` in `api.ts`, which never throw, in the style of `me()`.

## Out of scope

- The invitation table, routes and the acceptance in the Google callback (#6).
- Listing members or changing their roles; sending mail.
- Any stylesheet change: the pages use the classes from #5.

## Impact

- `apps/web/src/` (`MembersPage.tsx`, `AcceptInvitePage.tsx`, invitation calls in `api.ts`, header link in `WorkspaceHeader.tsx`, routes in `Root.tsx`, two messages in `SignInPage.tsx`)
