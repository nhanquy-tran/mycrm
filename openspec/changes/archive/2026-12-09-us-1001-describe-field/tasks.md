## Customisation
- [x] `apps/api/src/capabilities/customisation/definitions.ts`: `createDefinition`, used by `POST /customisation/fields` (no behaviour change; the CUS-02 tests stay as they are).
- [x] `apps/api/src/capabilities/customisation/describe.ts`: task `field-design`, the describe route handler and `settingsHandler`. Tests: `describe.test.ts` (CUS-20, CUS-22, CUS-23, CUS-26), `describe.db.test.ts` (CUS-21, CUS-24, CUS-25, CUS-27, CUS-28, CUS-29).
- [x] `routes.ts`: mount `POST /customisation/fields/describe` for admins; `index.ts` exports the handler and the task.

## Wiring
- [x] `apps/api/src/app.ts`: optional `customisation: { ai }` dep passed to the customisation routes.
- [x] `apps/api/src/main.ts`: pass the router; register `settingsHandler` for `settings` once at start-up.
