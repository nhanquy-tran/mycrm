# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/workspaces/mode.test.ts`: `WSP-70 unset mode is multi`, `WSP-70 an unknown mode stops start-up`.
- [ ] 1.2 `apps/api/src/capabilities/workspaces/single-mode.db.test.ts` (real Postgres, as `mycrm_app`, same skip rule as #2's `rls.test.ts`; see the note below for the empty database): `WSP-71 two new users in multi mode get two workspaces`, `WSP-72 first sign-up owns the workspace`, `WSP-72 two simultaneous first sign-ups create one workspace`, `WSP-73 a stranger is refused and nothing is created`, `WSP-73 a removed member cannot open a new workspace`, `WSP-73 members and invitees still get in`, `WSP-76 an unset mode refuses sign-in and creates nothing`.
- [ ] 1.3 `apps/api/src/capabilities/workspaces/single-mode.test.ts` (callback with fake Google and a recording pool): `WSP-73 the callback sets the mode and turns closed sign-ups into a redirect`.
- [ ] 1.4 New `apps/web/src/SignInPage.test.tsx`: `WSP-74 closed message is shown`. #5's `Root.test.tsx` stays unchanged.
- [ ] 1.5 `apps/api/src/compose.test.ts`: `WSP-75 compose defaults the api to single mode` (parse `docker-compose.yml` with `yaml`, already a root dev dependency).

Note for 1.2: the CI database is shared by every test file and already holds workspaces from other suites, so "no workspace" cannot be arranged by deleting rows. The `single` scenarios therefore run against a scratch database the test creates (`create database` with a random name, migrated with `migrate` from `@mycrm/db`) and drops in `afterAll`; the CI login is a superuser and may create databases. Record the approach in NOTES.md.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_single_workspace_mode.sql` (next free number on main at build time): `create or replace function public.sign_in_with_identity` with the same signature, the `mode_not_set` check first, the `app.mode` branch and the advisory lock; keep `security definer`, `search_path = ''` and grants.

## 3. API, web and deploy

- [ ] 3.1 Mode reader `readMode` and the `signInWithIdentity` wrapper in `apps/api/src/capabilities/workspaces/`; read the mode in `apps/api/src/main.ts`; pass it through `apps/api/src/app.ts`; the callback uses the wrapper and maps `signups_closed` and `mode_not_set` (design, Changes to earlier code).
- [ ] 3.1a #3's database tests (WSP-15 to WSP-18) set `app.mode` to `multi` before calling `sign_in_with_identity`; setup only, no assertion changes (design, Changes to earlier code).
- [ ] 3.2 Sign-in page message for `signups_closed` in `apps/web/src/SignInPage.tsx`.
- [ ] 3.3 `docker-compose.yml` api environment `MYCRM_MODE: ${MYCRM_MODE:-single}`; `MYCRM_MODE=` in `.env.example`.

## 4. Finish

- [ ] 4.1 Run `npm run check` and `npm run build`; fix every failure.
