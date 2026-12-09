## 1. Exports
- [x] 1.1 `captureReader(client)` in `capture/index.ts`

## 2. Resolver
- [x] 2.1 `resolveParticipant` returns `written` (quote, `kind`, `field` as the allow-list view property name) and calls optional `onWritten(client, written)` once, after every record and identity write, with the final list, before commit
- [x] 2.2 With a hook, fills of null columns on reused records are listed, not written; without a hook, #73 behaviour is unchanged

## 3. Captured items
- [x] 3.1 `resolveReleasedItem`, `ItemNotFoundError`, `ItemNotReleasedError` in `entity-resolution/captured.ts`; the hook skips an entry whose winner from `evidenceTx(client).getWinningValue` is a person edit and sends every other entry through `applyAiValue(..., { client, admitted: true })` (#118: the only AI write path; no own evidence export or winner check); export from `index.ts`

## 4. Tests (name the ENT id, written before the code)
- [x] 4.1 `captured.test.ts`, `captured-atomic.test.ts`, `captured-isolation.test.ts` in `apps/api/src/capabilities/entity-resolution/`; run ENT-44's concurrent case against the real database
- [x] 4.2 In `captured.test.ts`, a hook call to `applyAiValue` without `admitted: true` rejects and writes no `field_values` row (fail closed)
- [ ] 4.3 When US-0701 lands, replace `admitted: true` with the admission call before the hook's first `applyAiValue` (tracked in US-0701)
