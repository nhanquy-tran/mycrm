# Tasks

## Tests first
- [ ] `memory/tasks.test.ts`, `memory/extract.test.ts` (fake provider), `memory/extract.db.test.ts`, `entity-resolution/captured-facts.db.test.ts`, `evidence/fact-field.db.test.ts`.

## Evidence
- [ ] `evidence/store.ts`: add `findValue` to the transaction form; accept `fact:<predicate>` in `insertValue` and `findValue` only (a separate check; the shared target check keeps rejecting it for every other method).

## Memory
- [ ] `memory/tasks.ts`: declare `memory.extract` (mail text only as the task input).
- [ ] `memory/extract.ts`: `extractMailFacts`, output filter, admission before the call and on the write transaction, proposal on `propose`, evidence reuse, skip codes, `ExtractionUnavailableError`; export from `memory/index.ts`.
- [ ] `memory/handler.ts`: `registerFactHandler` for class `internal_write`, dispatching on `payload.kind`; `apps/api/src/main.ts`: call it once at start-up. Import `admit` and the proposal insert only through `decisions/index.ts`.

## Capture and resolver
- [ ] `capture/reader.ts`: `receivedAt`.
- [ ] `entity-resolution/captured.ts`: call `extractMailFacts` after the resolver; pass the skip report line to the report callback.
- [ ] `apps/worker/src/main.ts`: pass the router.
