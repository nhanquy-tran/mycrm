## Context

React 19 + Vite SPA in `apps/web`. `/api/*` reaches the API through nginx (production, port 8090) or the Vite proxy (dev). #4 provides `GET /api/me` (200 `MeResponse`, 401, 503) and `POST /api/auth/sign-out` (204, 503). #3 provides `/api/auth/google/start` and redirects failures to `/sign-in?error=<code>`. The existing `App` (product name and `API: up/down` from `/api/readyz`) and its tests stay as they are.

## Decisions

- **Routing:** `Root` reads `window.location.pathname` once on mount. `/sign-in` → `SignInPage`; `/` → shell; anything else → a not-found section with a link to `/`. Moving between pages is a full navigation through an injected `navigate(path)` (default `window.location.assign`), so the session cookie is re-read by the server every time.
- **Shell states:** `loading` (only "Loading…", no workspace content) → `/api/me` 200 → `ready` (header plus a home section "Welcome to <workspace name>"); 401 → `navigate("/sign-in")`; network error or any other status → `error`: "We can't reach mycrm right now." and a Retry button that calls `/api/me` again. No state other than `ready` renders the header or workspace data.
- **Header:** workspace name; displayName, or `email` when it is null; role label Admin, Member or Viewer; a "Sign out" button. Sign-out calls the API; 204 → `navigate("/sign-in")`; any failure → an inline alert "Sign-out failed. Please try again." and the person stays on the page (the session may still be valid, so we do not pretend otherwise).
- **Sign-in page:** renders `App` (product name, API status), then a link (an `<a>`, full navigation) "Sign in with Google" to `/api/auth/google/start`. If `?error=` is present it shows one message from a fixed map; React text only, never the raw parameter:
  `cancelled` "Sign-in was cancelled."; `invalid_request` "Your sign-in expired. Please try again."; `provider_error` "Google did not respond. Please try again."; `invalid_token` "We could not verify your Google sign-in."; `email_unverified` "Your Google email address is not verified."; `unavailable` "mycrm is unavailable right now. Please try again shortly."; any other value "Sign-in failed. Please try again."
- **API client:** `createApiClient(fetchFn = fetch)` returns `{ me(), signOut() }`. `me()` resolves `{ kind: "ok", me } | { kind: "unauthenticated" } | { kind: "error" }` and never throws; `signOut()` resolves `true` only on 204. Both send `credentials: "same-origin"`; sign-out uses `method: "POST"`. `Root` takes `api` and `navigate` as optional props for tests.
- **Styling:** new `apps/web/src/styles.css`, imported once in `main.tsx`: system font stack, `.page` (centred column, max width 960px), `.shell-header` (flex row, workspace name left, person, role and sign-out right, bottom border), `.button` (primary for the Google link and Retry, secondary for Sign out), `.alert` (error text colour with `role="alert"`), `.muted`. Every element in this change uses these classes.

## Wiring

- Forms: "Sign in with Google" is a link to `/api/auth/google/start` (the API redirects to Google; success returns to `/`, failure to `/sign-in?error=<code>` which shows the mapped message). "Sign out" calls `POST /api/auth/sign-out`; success navigates to `/sign-in`, failure shows "Sign-out failed. Please try again." Retry calls `GET /api/me` again.
- Navigation: `/` is the app entry; a 401 from `/api/me` redirects to `/sign-in`; sign-out goes to `/sign-in`; the not-found page links to `/`; the API's sign-in callback redirects to `/`.

## Data model

None. No table, column or stored data changes; the web stores nothing in local storage or cookies (the session cookie is HttpOnly and set by the API).

## Access

- Read: the shell reads only `/api/me`, which the API limits to the session's own user and workspace (#4, RLS from #2).
- Write: the shell writes nothing except sign-out of its own session.
- Filter: done by the API from the session; the web sends no workspace id.
- Volume: one small object per page load.
- Access columns: none in the web; the role is displayed, never sent back.

## Contracts

- Consumes `GET /api/me` → `MeResponse` (`packages/shared`), 401, 503; `POST /api/auth/sign-out` → 204, 503; the error codes listed above. No API, shared type or extension contract changes.

## Failure modes

- `/api/me` network failure, 5xx or unreadable JSON: error state with Retry; no workspace content.
- `/api/me` 401: redirect to `/sign-in`.
- Sign-out fails: alert, stays signed in visibly.
- Unknown error code: generic message.

## Alternatives

- **A router library:** gives client-side transitions, but two pages and a not-found do not need it; no new dependency.
- **Replace `App` and rewrite its tests:** would change tests written before this change; reusing `App` on the sign-in page keeps them intact.
- **Read the session from a non-HttpOnly cookie in the browser:** avoids a request, but exposes the session to scripts. Rejected.

## ADR impact

Follows ADR-0001 (React + Vite web app) and ADR-0008. No new or changed ADR.
