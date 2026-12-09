# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [x] 1.1 `apps/api/src/capabilities/workspaces/context.test.ts`: change `WSP-09 an error inside the context rolls back and releases the connection` to also assert `commit` was not sent and `release` got an `Error`; add `WSP-09 a successful rollback releases the connection for reuse` and `WSP-09 a commit that reports ROLLBACK rejects` (the fake client returns `{ command }` per statement).
- [x] 1.2 `apps/api/src/capabilities/workspaces/context.test.ts`: replace the body of `WSP-03 no API module queries the pool outside the context helpers` with the widened scan over `apps/api/src` and `apps/worker/src` and the explicit allowlist; add `WSP-03 the bypass scan flags each forbidden form` on fixture strings.
- [x] 1.3 `apps/api/src/capabilities/workspaces/rls.test.ts`: add `WSP-01 mycrm_app is not a superuser, cannot bypass RLS and cannot write the tables`; replace `WSP-04 app role cannot insert or change memberships` with `WSP-04 app role cannot insert, update or delete tenancy rows` (nine statements, keeps the viewer-role check); add `WSP-07 workspace context does not leak after the callback throws`.
- [x] 1.4 Run `npx vitest run apps/api/src/capabilities/workspaces/context.test.ts` and see the new WSP-09 tests fail before the code change.

## 2. Context (`apps/api/src/capabilities/workspaces/context.ts`)

- [x] 2.1 Release with the rollback error when rollback fails, without an argument otherwise; exactly one release per call.
- [x] 2.2 Throw when the commit result's `command` is `ROLLBACK`.

## 3. Finish

- [x] 3.1 Run `npm run check` and `npm run build`; with `DATABASE_URL` set, run `npx vitest run apps/api/src/capabilities/workspaces/rls.test.ts`.
- [x] 3.2 NOTES.md lists docs to update (expected: none).
