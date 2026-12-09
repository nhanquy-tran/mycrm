## Router
- [ ] Add `refused_injection`, the optional task fields and `delimiter` to `packages/ai/src/router/types.ts`
- [ ] `defineTask` rejects a task with `untrusted` and a missing declaration (`registry.ts`)
- [ ] `wrapData`, `DATA_RULE` and the guard order in `run.ts`; fixture key replaces the delimiter (`fake-provider.ts`, helper in `test-support.ts`)

## Egress
- [ ] Recorder maps `refused_injection` to its own outcome and error code (`egress/recorder.ts`)
- [ ] Migration widening the outcome check (next free number)

## Tests
- [ ] `packages/ai/src/router/injection.test.ts` (SAF-01 to SAF-03, SAF-05 to SAF-09)
- [ ] `packages/ai/src/egress/injection.db.test.ts` (SAF-04)
