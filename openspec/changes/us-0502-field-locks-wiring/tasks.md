# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/evidence/field-allowlist.test.ts`: EVD-70, EVD-71.
- [ ] 1.2 `apps/api/src/capabilities/records/field-locks.db.test.ts` (real Postgres): EVD-72 to EVD-79.

## 2. Evidence

- [ ] 2.1 Add `RECORD_FIELDS`, add `deals` to `RECORD_TABLES`, validate the field in `insertValue` and `recordPersonEdit`, add `evidenceTx(client)`; export both from `index.ts`.

## 3. Records

- [ ] 3.1 POST (non-null fields) and PATCH (body fields) record person edits in the same transaction for contacts, companies, deals.
- [ ] 3.2 `records/ai-value.ts` with `applyAiValue` (own transaction or a caller's client; validates with #58's shared helper); export from `index.ts`.

## 4. Finish

- [ ] 4.1 `npm run check`.
