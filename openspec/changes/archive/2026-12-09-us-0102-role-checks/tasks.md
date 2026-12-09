# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [x] 1.1 `apps/api/src/capabilities/workspaces/roles.test.ts` (app with an injected session lookup): `WSP-50 viewer write is refused before the handler runs`, `WSP-50 viewer can read`, `WSP-51 admin route admits admins only`, `WSP-51 declaring a role below the default fails at app creation`, `WSP-53 unknown role is refused`, `WSP-53 a new route without a session gets 401`, `WSP-54 the allowlist holds exactly the reviewed routes`.
- [x] 1.2 `apps/api/src/capabilities/workspaces/roles.db.test.ts` (real Postgres, same skip rule and seeding as #2's `rls.test.ts`): `WSP-52 a demoted member loses write access on the next request`.
- [x] 1.3 #4's `session.test.ts` and `session-db.test.ts` stay unchanged and must still pass.

## 2. API

- [x] 2.1 `apps/api/src/capabilities/workspaces/roles.ts`: role order, `roleAllows`, `requireRole`, method defaults, public allowlist, the creation-time declaration check; export from `index.ts`.
- [x] 2.2 `apps/api/src/app.ts`: mount the session and role middleware with `app.use("*")` before every route, skipping the allowlist; run the declaration check after all routes are registered (design, Changes to earlier code).
- [x] 2.3 `apps/api/src/capabilities/workspaces/routes.ts` (#4): remove the per-route `requireSession` from `GET /me`; nothing else changes.

## 3. Finish

- [x] 3.1 Run `npm run check` and `npm run build`; fix every failure.
