Depends on: #6, #10
Touches: decisions, workspaces, packages/shared/src/index.ts, packages/db/migrations, apps/api/src/app.ts, apps/api/src/main.ts

Story: US-0701
Feature: F-07
Implements #166

# Autonomy levels per action class and the one admission function

## Why

US-0701: an admin wants four autonomy levels per action class so the AI does only as much as the workspace trusts it to. ADR-0005 defines the classes, the defaults and the single admission function. This item delivers the store, `admit` and the admin settings API; the decision inbox, undo and every caller of `admit` are later items.

## What changes

- New capability `decisions` (`apps/api/src/capabilities/decisions`).
- Table `autonomy_settings` (workspace, action class, level), one row per class an admin changed; a class without a row uses the ADR-0005 default.
- `admit(client, { workspaceId, actor, actionClass })` answers `run`, `propose` or `refuse` with a reason. It runs on the caller's transaction and refuses unless that transaction's tenant is `workspaceId`.
- `GET /settings/autonomy` and `PUT /settings/autonomy`, admins only, audited by the #10 trigger.

## Out of scope

- Any UI, the decision inbox, undo and "who decided" records (US-0702, US-0703).
- Token scopes and agent tokens: ADR-0005 puts token scopes inside admission, and #191 (US-1202) adds that check to `admit` without changing its signature. Until then the actor stays `person`, `agent` or `system`. Recipient checks for external sends (SAF).
- Calling `admit` from existing routes or workers; each later item calls it for its own actions.
- Paid plans: until billing exists every workspace is on the free plan.
