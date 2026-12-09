Story: US-0102
Feature: F-01
Implements #7
Depends on: #2, #3, #4
Touches: workspaces, apps/api/src/app.ts

# Role checks in API middleware (viewer read-only)

## Why

Teammates join as admin, member or viewer (US-0102). The API must enforce those roles on every route so a viewer can read but never write, and a route that forgets to declare a role is still safe.

## What changes

- The session middleware from #4 and a new role check run on every API route except an explicit public allowlist (health, Google sign-in start and callback, sign-out). Routes no longer opt in to a session.
- Roles are ordered `admin` > `member` > `viewer`. By default `GET`, `HEAD` and `OPTIONS` need `viewer`; every other method needs `member`. A route can require more with `requireRole('admin')`; declaring less than the method default fails when the app is created.
- The role comes from the session context of #4, which reads the membership from the database on every request, so a role change applies to the next request.
- Fail closed: an unlisted route without a session gets 401 (from #4); a role value outside the three gets 403; the handler does not run.
- A pure `roleAllows(role, minimum)` exported from the workspaces capability index, for the admission function of ADR-0005 to reuse.

## Out of scope

- Changing a member's role or removing members (later item).
- Token scopes and autonomy levels (the admission function, a later feature).
- Web changes.

## Impact

- `apps/api/src/capabilities/workspaces/` (role order, middleware, allowlist)
- `apps/api/src/app.ts` (mount session and role middleware globally before all routes)
