# Tasks

## Tests first
- [ ] 1.1 `apps/api/src/capabilities/customisation/describe.test.ts` (fake router, fake store): CUS-21, CUS-22, CUS-23, CUS-24, CUS-29.
- [ ] 1.2 `apps/api/src/capabilities/customisation/describe.db.test.ts` (real Postgres, decisions routes): CUS-20, CUS-25, CUS-26, CUS-27, CUS-28.

## Build
- [ ] 2.1 Move the insert of `POST /customisation/fields` into `insertDefinition` (new `store.ts`) and call it from `routes.ts`; no behaviour change.
- [ ] 3.1 `field-design` task and `describeField` (new `describe.ts`): input and output validators, fixed system prompt, output through `parseDefinition`.
- [ ] 3.2 Route `POST /customisation/fields/describe` in `routes.ts`: role gate, body check, router call outside any transaction, one transaction with `admit` and `createProposal`, error mapping from design Contracts.
- [ ] 4.1 `createFieldFromProposal` and `registerFieldHandler` (new `handler.ts`), exported from `index.ts`.
- [ ] 5.1 Wiring: `app.ts` passes the AI router to `customisationRoutes`; `main.ts` calls `registerFieldHandler` once at start-up.
