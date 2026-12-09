# Notes

## Summary

- `api.ts`: replaced the stub `createInvitationsApi` with real calls to `/api/invitations` (POST, GET, DELETE). They never throw; non-2xx or network errors become `{ kind: "error", message }`.
- `MembersPage.tsx`: admin-only invite form, one-time read-only link with Copy, pending list with Revoke and inline errors. Other roles see "Only admins can manage members." and no list call is made.
- `AcceptInvitePage.tsx`: signed-out page with the sign-in link carrying `invite=<workspaceId>.<token>`, `rel="noreferrer"`, and a `no-referrer` meta tag while mounted.
- `Root.tsx`: `Shell` now takes a render child; routes `/members` (in shell) and `/invite/:workspaceId/:token` (outside). `WorkspaceHeader.tsx`: Members link for admins. `SignInPage.tsx`: two invitation error messages.

Verification: WSP-47 (`MembersPage.test.tsx`) and WSP-48 (`AcceptInvitePage.test.tsx`) pass; `npm run check` (163 tests) and `npm run build` pass.

## Test concerns

None.

## Docs to update

None.
