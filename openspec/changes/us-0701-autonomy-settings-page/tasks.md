# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/decisions/routes.test.ts`: DEC-06 (member and viewer read; replaces the #166 member-403 GET assertion, as the MODIFIED requirement says).
- [ ] 1.2 `apps/web/src/api.test.ts`: DEC-10.
- [ ] 1.3 `apps/web/src/AutonomyPage.test.tsx`: DEC-11 to DEC-16.
- [ ] 1.4 `apps/web/src/Root.test.tsx` and `apps/web/src/WorkspaceHeader.test.tsx`: DEC-17.

## 2. API

- [ ] 2.1 `apps/api/src/capabilities/decisions/` GET route: allow any workspace member; PUT stays admin-only.

## 3. Web

- [ ] 3.1 `apps/web/src/api.ts`: `createAutonomyApi` with `list` and `update`.
- [ ] 3.2 `apps/web/src/AutonomyPage.tsx`: rows, levels, default marker, locked external send levels, read-only for members and viewers, saving and errors.
- [ ] 3.3 `apps/web/src/Root.tsx`: `/settings/autonomy` route; `apps/web/src/WorkspaceHeader.tsx`: "Autonomy" link for every role.
