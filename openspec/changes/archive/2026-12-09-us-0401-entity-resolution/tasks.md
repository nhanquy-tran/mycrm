## 1. Database
- [x] 1.1 Migration `0019_entity_identities.sql`: table, RLS, policies, grants, audit trigger (harness fixture: see NOTES.md, test file not editable by the developer)

## 2. Records
- [x] 2.1 `recordsReader(client)` in `records/index.ts`: oldest contact by `lower(btrim(email))`, oldest company by `lower(btrim(domain))`, company by `lower(name)`
- [x] 2.2 `recordsWriter(client)` in `records/index.ts`: insert contact (with `email`), insert company (with `domain` or null), fill null columns

## 3. Entity resolution
- [x] 3.1 `isFreeMailDomain`, `parseSignature`, address normalising and `InvalidAddressError`
- [x] 3.2 `pgEntityResolver(pool).resolveParticipant({ workspaceId, ... })`: address, domain, then company-name locks; identity, then records fallback, then create; one transaction
- [x] 3.3 `index.ts` exports

## 4. Tests (name the ENT id)
- [x] 4.1 `migration.test.ts`, `resolve.test.ts`, `signature.test.ts`, `concurrency.test.ts`, `isolation.test.ts`, `failure.test.ts` in `apps/api/src/capabilities/entity-resolution/`, written before the code
