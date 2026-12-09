# Tasks

Build only after #69 has merged: it creates `apps/api/src/capabilities/capture/`, its `index.ts` and its `Deps` key. US-0301 (#71) and US-0304 (#72) add to the same files; append, never replace.

## 1. Tests first (each test title starts with its requirement ID; fake store where noted, real Postgres for the database tests)

- [ ] 1.1 `apps/api/src/capabilities/capture/exclusions.db.test.ts`: CAP-20 (isolation as `mycrm_app`: another workspace sees nothing, deleting B's rule changes 0 rows, inserting with B's id fails `42501`, no workspace set sees nothing), CAP-21 (kind `topic` fails the check; `addExclusion` stores the value trimmed and lowercased), CAP-22 (two concurrent inserts for the same kind and value leave one row).
- [ ] 1.2 `apps/api/src/capabilities/capture/exclusions.test.ts`: CAP-23 (a member lists only their workspace's rules newest first), CAP-24 (a member adds and a viewer gets 403; invalid input, including a value over 254 characters, 400 and a duplicate 409), CAP-25 (removing an own rule 204, another workspace's id and a repeat 404, a viewer 403), CAP-26 (a throwing store answers 503 and adds or removes nothing). Use a fake pool for the session and a fake store.
- [ ] 1.3 `apps/web/src/ExclusionsPage.test.tsx`: CAP-27 (a member lists rules and adds and removes them; a viewer sees the rules read-only and a failure shows an error).

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_capture_exclusions.sql` (`NNNN` = next free number on main): `-- owner: capture`, kind check, `unique (workspace_id, kind, value)`, enable and force RLS, select/insert/delete policies on `app.workspace_id`, no update grant, ADR-0010 audit trigger.

## 3. Shared types

- [ ] 3.1 `packages/shared/src/index.ts`: add `ExclusionKind` and `ExclusionRuleView`.

## 4. Capture capability (`apps/api/src/capabilities/capture/`)

- [ ] 4.1 `exclusion-store.ts` (new file in the capture folder that #69 creates; do not create or replace the capability): `pgExclusionStore(pool)` with `listExclusions`, `addExclusion` and `removeExclusion` (trim and lowercase the value, write as actor `person`); export the `ExclusionStore` type.
- [ ] 4.2 `exclusions.ts`: `exclusionRoutes(pool, store)` for `GET`, `POST` and `DELETE /capture/exclusions` (validation including the 254-character limit, 201/204/400/404/409/503, member default for writes); add its exports and `pgExclusionStore` to the existing capture `index.ts` alongside #69's exports.
- [ ] 4.3 `apps/api/src/app.ts`: register `exclusionRoutes` under the session middleware; add `captureExclusions: ExclusionStore` to `Deps` next to #69's capture store key.

## 5. Web

- [ ] 5.1 `apps/web/src/api.ts`: add `listExclusions`, `addExclusion` and `removeExclusion` to the client, never throwing.
- [ ] 5.2 `apps/web/src/ExclusionsPage.tsx`: list, add form and Remove buttons with loading, error and viewer states.
- [ ] 5.3 `apps/web/src/Root.tsx` and `WorkspaceHeader.tsx`: add the `/exclusions` route and the header link for `admin` and `member`.

## 6. Finish

- [ ] 6.1 Run `npm run check` and fix all failures.
