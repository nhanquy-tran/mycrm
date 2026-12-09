# Design: invitation pages

Builds on #5 (`Root` path routing, header, `.alert` and form classes in `apps/web/src/styles.css`, `me()` in `api.ts`) and #6 (`/api/invitations` routes, `InvitationView`, the `invite` parameter of Google start and its two error codes).

## Decisions a builder could get wrong

- The admin check on the page uses the role from `me()`; it only hides the UI. The API (#6, `requireRole('admin')`) is the control, so a non-admin who calls it still gets 403.
- The link from `POST /api/invitations` is shown once, in a read-only field with a Copy button; it is never stored in the browser (no local storage, no URL) and is gone after a reload. The pending list shows `InvitationView` fields only.
- The accept page builds `href` `/api/auth/google/start?invite=<workspaceId>.<token>` from the path, URL-encoding both parts. It does not call `me()` or any other API, so it works signed out and never sends the token anywhere but to start.
- **No referrer.** The token is in the accept page's URL, so the page must not leak it in a `Referer` header (to the API's logs, or on to Google through the redirect). While mounted, `AcceptInvitePage` adds `<meta name="referrer" content="no-referrer">` to `document.head` (removed on unmount), and its sign-in link carries `rel="noreferrer"`. This is the page-level form of `Referrer-Policy: no-referrer`; a single-page app has no per-route response header.
- The invitation API calls never throw: a network error or a non-2xx answer becomes an error result that the page shows in an `.alert`.

## Data model

None. The pages store nothing; invitations live in #6's table.

## Contracts

- Uses #6's `POST /api/invitations`, `GET /api/invitations`, `DELETE /api/invitations/:id`, the `InvitationView` type from `packages/shared` and `WorkspaceRole` from #4. No new API, type or shared file.
- Sign-in message map gains: `invite_invalid` → "This invitation link is no longer valid. Ask your admin for a new one."; `invite_email_mismatch` → "This invitation is for a different email address. Sign in with the invited Google account."

## Failure modes

- Create fails (400, 403, 409, 503 or network): an `.alert` with the error, inputs kept, no link shown.
- List fails: an `.alert` in place of the pending list; the form stays usable.
- Revoke fails: an inline `.alert` on that row; the row stays.
- `me()` fails or the role is not admin: the page shows no form and no list (fails closed).

## Alternatives

- Put the invite form in a settings dialog on the shell: no shell settings exist yet, and a page is simpler to route and test.
- Accept by a signed-in API call from the accept page: rejected in #6, because new invitees have no session yet.

## ADR impact

- Follows ADR-0005 (role checks are server-side; the UI only hides). No new ADR.

## Wiring

- Forms: the invite form on the Members page (email, role select) calls `createInvitation` (`POST /api/invitations`); success shows the link in a read-only field with a Copy button and adds the row to the pending list; failure shows an `.alert` and keeps the inputs. Each pending row has a Revoke button calling `revokeInvitation` (`DELETE /api/invitations/:id`); success removes the row, failure shows an inline `.alert`. The accept page has one "Sign in with Google to accept" link to `/api/auth/google/start?invite=...`; success lands on `/` in the invited workspace, failure on `/sign-in?error=<code>` with the mapped message.
- Navigation: `Root` adds `/members` (inside the shell; admins see the form, others see "Only admins can manage members.") and `/invite/:workspaceId/:token` (`AcceptInvitePage`, outside the shell, works signed out). The header shows a Members link to `/members` for admins. Styling uses the classes in `apps/web/src/styles.css`; no stylesheet change.

## Changes to earlier code

- #5 `SignInPage.tsx`: two entries in the message map. #9 also adds an entry (`signups_closed`); either change can land first, and the one that lands second adds its entries to the map on main. `WorkspaceHeader.tsx`: a Members link for `admin`. `Root.tsx`: two routes. `api.ts`: three invitation calls. #5's tests stay unchanged.
