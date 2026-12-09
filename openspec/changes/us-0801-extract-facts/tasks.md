# Tasks

## Tests first
- [ ] `memory/tasks.test.ts`, `memory/extract.test.ts` (fake provider), `memory/extract.db.test.ts`, `entity-resolution/captured-facts.db.test.ts`, and a fact-field case in `evidence/field-allowlist.test.ts`.

## Evidence
- [ ] Accept `fact:<predicate>` in `insertValue` (`evidence/store.ts`).

## Memory
- [ ] `memory/tasks.ts`: declare `memory.extract`.
- [ ] `memory/extract.ts`: `extractMailFacts`, output filter, admission, evidence, `ExtractionUnavailableError`; export from `memory/index.ts`.

## Capture and resolver
- [ ] `capture/reader.ts`: `receivedAt`.
- [ ] `entity-resolution/captured.ts`: call `extractMailFacts` after the resolver.
- [ ] `apps/worker/src/main.ts`: pass the router.
