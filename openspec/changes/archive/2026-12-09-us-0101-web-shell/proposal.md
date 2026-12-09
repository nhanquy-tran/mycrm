Depends on: #2, #3, #4
Touches: workspaces, apps/web/src
Story: US-0101
Feature: F-01
Implements #5

## Why

A person needs a page to sign in from and, once signed in, a frame that shows which workspace and role they are working in, with a way to sign out (US-0101). Every later screen lives inside this shell. It must never show workspace content when the session is missing or the API cannot confirm it (fail closed).

## What Changes

- `Root` replaces `App` as the component `main.tsx` renders. It routes by path without a router library: `/sign-in` shows `SignInPage`; `/` shows the shell after `GET /api/me` succeeds; any other path shows a not-found page.
- `SignInPage`: the product name and API status (the existing `App` component, unchanged), a "Sign in with Google" link to `/api/auth/google/start`, and a message for each `?error=` code from #3.
- `WorkspaceHeader`: workspace name, the person's name and role, and a sign-out button (`POST /api/auth/sign-out`).
- `createApiClient`: typed calls to `/api/me` and `/api/auth/sign-out` using `MeResponse` from `packages/shared` (#4).
- `apps/web/src/styles.css`: the app's first global stylesheet.

## Capabilities

### New Capabilities
- `workspaces`: adds the web shell to the capability started by #2.

## Out of scope

- Any API or database change (the endpoints come from #3 and #4).
- Workspace switching, member lists, settings and real home content.
- A router library, client-side transitions and deep-link return after sign-in.
- Microsoft sign-in button (#18 on hold).

## Impact

- New: `apps/web/src/Root.tsx`, `SignInPage.tsx`, `WorkspaceHeader.tsx`, `api.ts`, `styles.css` and tests in `apps/web/src`.
- Changed: `apps/web/src/main.tsx` renders `Root` and imports the stylesheet. `App.tsx` and `App.test.tsx` stay unchanged.
- nginx and the Vite dev server already fall back to `index.html` for `/sign-in`. After merge the lead adds `/sign-in` to `product.pages` in `.factory/config.yml` (protected path, not edited here).
