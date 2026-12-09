# Notes

## Summary
- `definitions.ts` (new; the task named it but it did not exist on main): `createDefinition` plus the shared `DefRow`, `COLUMNS` and `view`. `POST /customisation/fields` now calls it, with no behaviour change.
- `describe.ts`: task `field-design` (its output validator is `parseDefinition`), `describeField` (the route logic) and `settingsHandler` (kind `custom_field`; 23505 gives stale `key-exists`, CF001 gives stale `limit-reached`).
- `routes.ts` mounts `POST /customisation/fields/describe` (admin only). `app.ts` takes an optional `customisation: { ai }` dep. `main.ts` passes the router and registers `settingsHandler` for `settings`.
- Verification: `npm run check` (typecheck, lint, 690 tests) and `npm run build` pass. `describe.test.ts` covers CUS-20, 22, 23 and 26. `describe.db.test.ts` covers CUS-21, 24, 25, 27, 28 and 29; I could not tell whether it ran against a database here, because the shell blocked the check of `DATABASE_URL`. CI runs it.
- Not run: `pack-gates.sh` and `module-check.mjs` were refused by the sandbox (they need approval). Run them before merge.

## Docs to update
- `docs/architecture.md`: customisation owns the `settings` proposal handler, which dispatches on `payload.kind`.
- A web form for the sentence (an admin can reach this only through the API until then): open a follow-up item under F-10.
