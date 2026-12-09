# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [x] 1.1 `apps/web/src/MembersPage.test.tsx`: `WSP-47 admin invites from the Members page and sees the link`, `WSP-47 a member sees no invite form`.
- [x] 1.2 `apps/web/src/AcceptInvitePage.test.tsx`: `WSP-48 the accept page links to sign-in with the invitation`, `WSP-48 the sign-in page explains invitation errors`, `WSP-48 the accept page sends no referrer`.

## 2. Web (`apps/web/src/`)

- [x] 2.1 `createInvitation`, `listInvitations`, `revokeInvitation` in `api.ts` (never throw).
- [x] 2.2 `MembersPage.tsx` with invite form, link and Copy, pending list with Revoke; Members link in `WorkspaceHeader.tsx` for admins.
- [x] 2.3 `AcceptInvitePage.tsx` (no-referrer meta while mounted, `rel="noreferrer"` on the link; design); `Root.tsx` routes for `/members` and `/invite/:workspaceId/:token`; two messages in `SignInPage.tsx`.

## 3. Finish

- [x] 3.1 Run `npm run check` and `npm run build`; fix every failure.
