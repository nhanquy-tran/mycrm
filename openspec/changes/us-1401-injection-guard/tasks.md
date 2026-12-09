## Router
- [ ] Add `refused_injection`, the optional task fields, optional `delimiter` on the provider request and optional `randomHex` on the router ports to `packages/ai/src/router/types.ts`
- [ ] `defineTask` rejects a task with `untrusted` and a missing declaration (`registry.ts`)
- [ ] `wrapData`, `DATA_RULE` and the guard order in `run.ts`; draw tokens from `randomHex` (default node crypto); `DATA_RULE` only for untrusted tasks; fixture key replaces the delimiter only when present (`fake-provider.ts`, helper in `test-support.ts`)

## Egress
- [ ] Recorder maps `refused_injection` to its own outcome and error code (`egress/recorder.ts`)
- [ ] Add `refused_injection` to the outcome union in `packages/shared/src/ai-egress.ts`
- [ ] Migration widening the outcome check (next free number; drop and re-add the check in one file)

## Tests
- [ ] `packages/ai/src/router/injection.test.ts` (SAF-01 to SAF-03, SAF-05 to SAF-09)
- [ ] `packages/ai/src/egress/injection.db.test.ts` (SAF-04, including the row read back through `listEgress`)
