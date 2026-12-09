## 1. Database
- [ ] 1.1 Migration `NNNN_entity_identities.sql` (next free number): table, RLS, policies, grants, audit trigger, harness fixture

## 2. Records
- [ ] 2.1 `recordsWriter(client)` in `records/index.ts`: insert contact, insert company, fill null columns

## 3. Entity resolution
- [ ] 3.1 `isFreeMailDomain`, `parseSignature`, address normalising and `InvalidAddressError`
- [ ] 3.2 `pgEntityResolver(pool).resolveParticipant` with locks and one transaction
- [ ] 3.3 `index.ts` exports

## 4. Tests (name the ENT id)
- [ ] 4.1 `migration.test.ts`, `resolve.test.ts`, `signature.test.ts`, `concurrency.test.ts`, `isolation.test.ts`, `failure.test.ts` in `apps/api/src/capabilities/entity-resolution/`, written before the code
