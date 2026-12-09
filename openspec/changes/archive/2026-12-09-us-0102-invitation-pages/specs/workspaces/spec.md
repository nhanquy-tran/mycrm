## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

### Requirement: WSP-47 Admins invite and copy the link in the web app
The Members page SHALL let admins invite by email and role, copy the link, see pending invitations and revoke them. It MUST NOT show the form to members or viewers.

#### Scenario: WSP-47 admin invites from the Members page and sees the link
- **GIVEN** an admin on `/members` and an API that returns a link
- **WHEN** they enter an email, pick `viewer` and submit
- **THEN** the page shows the link with a Copy button and the email in the pending list; when the API fails, it shows the error and keeps the inputs

#### Scenario: WSP-47 a member sees no invite form
- **GIVEN** a signed-in member
- **WHEN** they open `/members`
- **THEN** the page shows "Only admins can manage members.", no invite form and no pending list, and the header has no Members link

### Requirement: WSP-48 The accept page starts sign-in with the invitation
The page at `/invite/:workspaceId/:token` SHALL work signed out and link to Google sign-in with the invitation attached. The sign-in page SHALL explain `invite_invalid` and `invite_email_mismatch`. The accept page MUST NOT send its URL as a referrer.

#### Scenario: WSP-48 the accept page links to sign-in with the invitation
- **GIVEN** the path `/invite/<workspace id>/<token>`
- **WHEN** `Root` renders
- **THEN** a link "Sign in with Google to accept" has `href` `/api/auth/google/start?invite=<workspace id>.<token>` and `me()` was not called

#### Scenario: WSP-48 the sign-in page explains invitation errors
- **GIVEN** `/sign-in?error=invite_invalid`, and separately `/sign-in?error=invite_email_mismatch`
- **WHEN** `Root` renders each
- **THEN** the alerts are "This invitation link is no longer valid. Ask your admin for a new one." and "This invitation is for a different email address. Sign in with the invited Google account."

#### Scenario: WSP-48 the accept page sends no referrer
- **GIVEN** the accept page opened at `/invite/<workspaceId>/<token>`
- **WHEN** it renders, and then unmounts
- **THEN** while mounted `document.head` has `<meta name="referrer" content="no-referrer">` and the sign-in link has `rel="noreferrer"`, and after unmount the meta element is gone
