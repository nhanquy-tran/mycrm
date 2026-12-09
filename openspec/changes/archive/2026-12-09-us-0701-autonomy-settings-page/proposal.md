Depends on: #166
Touches: decisions, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/api.ts

Story: US-0701
Feature: F-07
Implements #167

# Autonomy settings page for admins

## Why

US-0701: an admin wants to set the four autonomy levels per action class so the AI does only as much as the workspace trusts it to. #166 delivers the levels, the admission function and `GET`/`PUT /settings/autonomy`; this item gives them a page. Members and viewers see the same page read-only, so everyone knows what the AI may do on its own.

## What changes

- New page `/settings/autonomy` (`AutonomyPage.tsx`): one row per action class (the eight classes of ADR-0005, in the order the API returns them) with the four levels Suggest, Do and tell me, Do silently and Off; the current level is selected and a class still on its default says so.
- Admins change a level with one click; the page sends `PUT /settings/autonomy` and shows the saved level, or reverts and explains on failure.
- External send: Do and tell me and Do silently are shown locked with "Locked on the free plan" for every role (the #166 plan cap).
- Members and viewers see every level with the controls disabled and the note "Only admins can change autonomy levels."
- A web client `createAutonomyApi` in `api.ts`, the route in `Root.tsx` and an "Autonomy" header link for every role.
- API: `GET /settings/autonomy` answers every workspace member, not only admins (MODIFIED DEC-06); `PUT` stays admin-only. Without it the issue's read-only view for members and viewers has no data.

## Out of scope

- Any change to levels, defaults, the plan cap, the admission function or `PUT` (all #166).
- Paid plans and unlocking external send; billing does not exist yet.
- The decision inbox, undo and "who decided" (US-0702, US-0703).
- A history of level changes on this page; the audit log (#10) already records each PUT.
