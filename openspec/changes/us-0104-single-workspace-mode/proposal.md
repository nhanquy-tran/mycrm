Story: US-0104
Feature: F-01
Implements #9
Depends on: #2, #3, #5, #6
Touches: workspaces, packages/db/migrations, apps/api/src/app.ts, apps/api/src/main.ts, apps/api/src/compose.test.ts, apps/web/src/SignInPage.tsx, apps/web/src/SignInPage.test.tsx, docker-compose.yml, .env.example

# Single-workspace mode for self-hosting

## Why

A self-hoster runs mycrm from one Docker Compose file and keeps the data on their own server (US-0104). On their server there is one company: the first person to sign up owns the workspace, and after that people join only by invitation.

## What changes

- Environment variable `MYCRM_MODE`: `single` or `multi`; unset means `multi`. Any other value stops the API at start-up.
- `multi` (hosted): unchanged; each new sign-up gets its own workspace (#3).
- `single`: the first sign-up creates the only workspace and becomes its admin. After that, sign-in without a membership is refused with `signups_closed` and creates nothing; people join through an invitation link (#6). Existing members sign in as usual.
- The sign-in function of #3 learns the mode from a transaction-local setting `app.mode` that the API sets on every sign-in call. An unset or unknown `app.mode` fails closed: the function raises `mode_not_set` and creates nothing, so a caller that forgets the mode cannot reopen sign-ups. A new migration replaces the function body (same signature); concurrent first sign-ups are serialised by a transaction-scoped advisory lock.
- The #3 callback and #3's database tests set the mode before calling the function.
- The sign-in page shows "Sign-ups are closed on this server. Ask your admin for an invitation link." for `signups_closed`.
- `docker-compose.yml` passes `MYCRM_MODE` to the api service, default `single`; `.env.example` lists the name.

## Out of scope

- Switching an existing server between modes (no data change either way).
- A setup wizard or first-run screen; licence checks.

## Impact

- `packages/db/migrations/NNNN_single_workspace_mode.sql` (NNNN: the next free number on main at build time)
- `apps/api/src/capabilities/workspaces/` (mode reader; `signInWithIdentity` wrapper sets `app.mode`), `apps/api/src/app.ts`, `apps/api/src/main.ts`, `apps/api/src/compose.test.ts`; #3's callback and its database tests (set the mode)
- `apps/web/src/SignInPage.tsx` (one message)
- `docker-compose.yml`, `.env.example`
