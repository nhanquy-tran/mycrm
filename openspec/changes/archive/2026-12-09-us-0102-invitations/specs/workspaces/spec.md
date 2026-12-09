## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

### Requirement: WSP-40 Admins create single-use invitation links
An admin SHALL create an invitation for an email and a role of `admin`, `member` or `viewer`. The API MUST return the link once and MUST store only a keyed HMAC of the token. Members and viewers MUST NOT create invitations.

#### Scenario: WSP-40 admin creates an invitation and only the hash is stored
- **GIVEN** an admin of workspace A
- **WHEN** they post `{ email: "Sam@Example.com", role: "member" }` to `/invitations`
- **THEN** the response is 201 with a link containing a token, the row has email `sam@example.com`, role `member`, `expires_at` 7 days after `created_at`, and no column contains the token

#### Scenario: WSP-40 member cannot invite and unknown roles are rejected
- **GIVEN** a member and an admin of workspace A
- **WHEN** the member posts an invitation, and the admin posts one with role `owner`
- **THEN** the member gets 403, the admin gets 400, and no invitation row exists

### Requirement: WSP-41 Accepting adds the membership once
A person who signs in with Google from an invitation link, with a verified email equal to the invited email, SHALL become a member with the invited role and be signed into that workspace. An invitation MUST work once.

#### Scenario: WSP-41 a new person accepts and gets the invited role
- **GIVEN** a pending viewer invitation for `sam@example.com` in workspace A and no user for Sam
- **WHEN** Sam signs in with Google as `sam@example.com` from the link
- **THEN** Sam has a viewer membership in A and no workspace of their own, the invitation has `accepted_at` and `accepted_by` set, and the session is for workspace A

#### Scenario: WSP-41 a used link is refused
- **GIVEN** an invitation that Sam already accepted
- **WHEN** the same link is used again, by Sam or by anyone else
- **THEN** sign-in ends at `/sign-in?error=invite_invalid` and no second membership exists

### Requirement: WSP-42 Expired and revoked links are refused
An invitation MUST be refused after its 7-day expiry or after an admin revoked it, with the same answer as an unknown link.

#### Scenario: WSP-42 expired or revoked link is refused like an unknown one
- **GIVEN** one invitation whose `expires_at` has passed and one an admin revoked with `DELETE /invitations/:id`
- **WHEN** the invitee signs in from either link
- **THEN** both end at `/sign-in?error=invite_invalid`, the same as a made-up token, and no membership is created

#### Scenario: WSP-42 a malformed invite parameter is refused before Google
- **GIVEN** Google sign-in is configured
- **WHEN** the client calls `GET /auth/google/start?invite=not-a-uuid.x!y`
- **THEN** the response is 302 to `/sign-in?error=invite_invalid`, no redirect to Google is made and no `mycrm_oauth` cookie is set

### Requirement: WSP-43 The verified email must match the invitation
Acceptance MUST be refused when the verified Google email differs from the invited email, and the invitation MUST stay usable by the right person.

#### Scenario: WSP-43 forwarded link is refused for another email
- **GIVEN** a pending invitation for `sam@example.com`
- **WHEN** Kim signs in from the link as `kim@example.com`
- **THEN** sign-in ends at `/sign-in?error=invite_email_mismatch`, Kim has no membership in A and no session, and the invitation is still pending

### Requirement: WSP-44 One pending invitation per email
A workspace SHALL have at most one pending invitation per email, enforced by a unique index. Inviting an email again MUST revoke its earlier pending link.

#### Scenario: WSP-44 re-inviting revokes the earlier link
- **GIVEN** a pending invitation for `sam@example.com` with link L1
- **WHEN** an admin invites `sam@example.com` again and gets link L2
- **THEN** L1 is refused with `invite_invalid` and L2 can be accepted

#### Scenario: WSP-44 two concurrent invitations leave one pending
- **GIVEN** no invitation for `sam@example.com` in workspace A
- **WHEN** two pending invitations for that email are inserted in concurrent transactions
- **THEN** exactly one commits and the other fails on the unique index

### Requirement: WSP-45 Invitations are limited to their workspace
The `invitations` table MUST have forced row-level security limited to `app.workspace_id`, and `mycrm_app` MUST NOT be able to change `workspace_id`, `role`, `email`, `token_hash` or `accepted_at`.

#### Scenario: WSP-45 another workspace cannot see or change invitations
- **GIVEN** invitations in workspaces A and B
- **WHEN** `mycrm_app` in workspace B selects A's invitation, sets its `revoked_at`, and sets its `role`
- **THEN** it sees no row of A, the revoke changes nothing, and the role update is denied with 42501

#### Scenario: WSP-45 no workspace set sees no invitations
- **GIVEN** invitations in workspace A
- **WHEN** `mycrm_app` selects from `invitations` without `app.workspace_id`
- **THEN** it gets zero rows and no error

### Requirement: WSP-46 Acceptance fails closed
If the database fails while accepting, sign-in MUST end without a session, MUST NOT add a membership and MUST leave the invitation pending.

#### Scenario: WSP-46 accept fails and the invitation stays pending
- **GIVEN** a pending invitation and an `accept_invitation` call that throws
- **WHEN** the invitee signs in from the link
- **THEN** sign-in ends at `/sign-in?error=unavailable` with no session cookie, there is no membership, and `accepted_at` is null
