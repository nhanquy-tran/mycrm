# mycrm rules for the test writer

- Test titles start with the requirement ID and copy the scenario title exactly (`REC-03 a contact cannot link to a company in another workspace`); the eval matches them character for character.
- Tests that need Postgres go in `*.db.test.ts` and use `createPool` from `@mycrm/db`; they skip without `DATABASE_URL`.
- Import other capabilities only through their `index.ts`, test helpers included.
- A test that runs ESLint or spawns a process gets an explicit timeout of 30 s.
- A change that adds a table with `workspace_id` adds its fixture to `fixtures` in `packages/db/src/isolation.db.test.ts` in the same test commit; the developer cannot edit test files, so a missing fixture fails the build.
- Assert counts of shared or trigger-written tables (`audit_events`, `field_values`) as a change from a count taken before the action, never as an absolute number: `newWorkspace()` and other fixtures already write audit rows.
- No non-null assertions (`!`) in tests: lint forbids them (`@typescript-eslint/no-non-null-assertion`) and the developer cannot fix test files. Use `as HTMLInputElement`, a guard, or `getByLabelText` on a unique label.
- A fake `pg.Pool` in a unit test exposes `connect()` returning a client with `query` and `release`: production code reaches the database only through `withWorkspace`/`withAppRole` (WSP-03 forbids direct `pool.query`), so a fake with only `query` forces a forbidden implementation.
- Fixtures must make the scenario possible: a test that clicks a control on a field gives that field a value if empty fields hide the control.
