## 1. Tests first

- [x] 1.1 Write `apps/web/src/Root.test.tsx` (Testing Library, fake `api` and `navigate`; set the path with `window.history.replaceState`): `WSP-30 an unauthenticated visit to / goes to /sign-in`, `WSP-31 the sign-in page links to /api/auth/google/start`, `WSP-32 the sign-in page shows a message for a known error code and a generic one for an unknown code`, `WSP-33 a signed-in user sees the workspace name, their name and role in the header`, `WSP-34 sign-out posts to /api/auth/sign-out and goes to /sign-in`, `WSP-35 a failed sign-out shows an error and stays signed in`, `WSP-36 when /api/me fails the shell shows a retry message and no workspace content`, `WSP-37 the shell shows only a loading state until /api/me answers`, `WSP-38 an unknown path shows a not-found page with a link home`.
- [x] 1.2 Write `apps/web/src/api.test.ts`: `WSP-39 the API client maps /api/me and sign-out responses`.
- [x] 1.3 Leave `apps/web/src/App.test.tsx` unchanged; it must still pass.

## 2. Web

- [x] 2.1 Add `apps/web/src/api.ts` (`createApiClient`, `ApiClient` type) using `MeResponse` from `@mycrm/shared`.
- [x] 2.2 Add `apps/web/src/SignInPage.tsx`, `apps/web/src/WorkspaceHeader.tsx` and `apps/web/src/Root.tsx` (design, Decisions and Wiring).
- [x] 2.3 Add `apps/web/src/styles.css`; make `apps/web/src/main.tsx` import it and render `Root`.

## 3. Finish

- [x] 3.1 Run `npm run check` and `npm run build`; fix every failure.
