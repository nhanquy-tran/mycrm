# mycrm rules for the test writer

- Test titles start with the requirement ID and copy the scenario title exactly (`REC-03 a contact cannot link to a company in another workspace`); the eval matches them character for character.
- Tests that need Postgres go in `*.db.test.ts` and use `createPool` from `@mycrm/db`; they skip without `DATABASE_URL`.
- Import other capabilities only through their `index.ts`, test helpers included.
- A test that runs ESLint or spawns a process gets an explicit timeout of 30 s.
