## 1. Exports
- [ ] 1.1 `evidenceWriter(client)` in `evidence/index.ts`; `captureReader(client)` in `capture/index.ts`

## 2. Resolver
- [ ] 2.1 `resolveParticipant` returns `written` (with quote) and runs optional `onWritten(client, written)` before commit

## 3. Captured items
- [ ] 3.1 `resolveReleasedItem`, `ItemNotFoundError`, `ItemNotReleasedError` in `entity-resolution/captured.ts`; export from `index.ts`

## 4. Tests (name the ENT id, written before the code)
- [ ] 4.1 `captured.test.ts`, `captured-atomic.test.ts`, `captured-isolation.test.ts` in `apps/api/src/capabilities/entity-resolution/`
