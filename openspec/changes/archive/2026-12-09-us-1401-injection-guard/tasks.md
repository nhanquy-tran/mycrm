## Router
- [x] Add `refused_injection`, the optional task fields, optional `delimiter` on the provider request and optional `randomHex` on the router ports to `packages/ai/src/router/types.ts`
- [x] `defineTask` rejects a task with `untrusted` and a missing declaration (`registry.ts`)
- [x] `wrapData`, `DATA_RULE` and the guard order in `run.ts`; draw tokens from `randomHex` (default node crypto); `DATA_RULE` only for untrusted tasks; fixture key replaces the delimiter only when present (`fake-provider.ts`, helper in `test-support.ts`)

## Egress
- [x] Recorder maps `refused_injection` to outcome `invalid_output`, error code `refused_injection` and `refusal_reason` `injection` (`egress/recorder.ts`)
- [x] Add `refusalReason: "injection" | null` to the row type in `packages/shared/src/ai-egress.ts`; `listEgress` selects and maps `refusal_reason` (`egress/list.ts`)
- [x] Add-only migration (next free number): nullable `refusal_reason` with its value check, the check tying it to outcome `invalid_output`, and the update grant on the new column; no drop or rename

## Tests
- [x] `packages/ai/src/router/injection.test.ts` (SAF-01 to SAF-03, SAF-05 to SAF-09)
- [x] `packages/ai/src/egress/injection.db.test.ts` (SAF-04, including the row read back through `listEgress`)
