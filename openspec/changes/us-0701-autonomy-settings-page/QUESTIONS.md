# Questions for #167 (US-0701: Autonomy settings page for admins)

No proposal was written: the issue conflicts with the spec of #166 (`openspec/changes/us-0701-autonomy-admission`).

## Conflict

- #167 says "viewers and members see it read-only", so the page must show levels to members and viewers.
- #166 requirement DEC-06 says `GET /settings/autonomy` is for admins only: a member or viewer gets 403 (scenario "DEC-06 an admin reads defaults and changed levels").
- #167 touches only `apps/web`, so it cannot change the API. Without a change, a member or viewer page has no way to read the levels.

## Options

1. **Recommended: change DEC-06 in #166** before it is built, so `GET /settings/autonomy` answers any member of the workspace (admin, member, viewer) and `PUT` stays admin-only. Then #167 is web only: an autonomy settings page, an `autonomy` client in `api.ts`, the `/settings/autonomy` route in `Root.tsx`, a header link, read-only controls for non-admins, and the locked `external_send` row (capped at `suggest`, shown as locked on the free plan).
2. **Add a MODIFIED DEC-06 in this change** (touching `decisions` and the API routes file). It works only if #166 is merged first, and the issue's "Touches: apps/web" would have to widen.
3. **Admins only**: drop "read-only for members and viewers"; they see "Only admins can see autonomy settings." (like the audit page). This contradicts the issue text.

## Also

- Requirement IDs `DEC-10..19` are allocated; #166 uses `DEC-01..09`, so there is no clash.
- Build order: the page imports `ActionClass` and `AutonomyLevel` from `@mycrm/shared`, which #166 adds, so `Depends on: #166` stays.
