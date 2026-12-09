## 1. Exports
- [ ] 1.1 `evidenceWriter(client)` in `evidence/index.ts`; `captureReader(client)` in `capture/index.ts`

## 2. Resolver
- [ ] 2.1 `resolveParticipant` returns `written` (with quote, `field` as the allow-list view property name) and calls optional `onWritten(client, written)` once, after every record and identity write, with the final `written` list, before commit
- [ ] 2.2 Each record column write checks `getWinningValue` on the transaction client; a person winner (including null) means no write and no `written` entry

## 3. Captured items
- [ ] 3.1 `resolveReleasedItem`, `ItemNotFoundError`, `ItemNotReleasedError` in `entity-resolution/captured.ts`; export from `index.ts`

## 4. Tests (name the ENT id, written before the code)
- [ ] 4.1 `captured.test.ts`, `captured-atomic.test.ts`, `captured-isolation.test.ts` in `apps/api/src/capabilities/entity-resolution/`
