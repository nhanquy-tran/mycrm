# Tasks

## 0. Before starting

- [x] 0.1 Do not start until #58 is merged (deals table, deals routes, `readFields` in `records/helpers.ts`).

## 1. Tests first (titles start with the requirement ID)

- [x] 1.1 `apps/api/src/capabilities/evidence/field-allowlist.test.ts`: EVD-70, EVD-71.
- [x] 1.2 `apps/api/src/capabilities/records/field-locks.db.test.ts` (real Postgres): EVD-72 to EVD-79.

## 2. Evidence

- [x] 2.1 Add `RECORD_FIELDS`, add `deals` to `RECORD_TABLES`, validate the field in `insertValue` and `recordPersonEdit`, add `evidenceTx(client)`; export both from `index.ts`.

## 3. Records

- [x] 3.1 POST (non-null fields) and PATCH (body fields) record person edits in the same transaction for contacts, companies and deals, through one shared helper in `records/`.
- [x] 3.2 `records/ai-value.ts` with `applyAiValue` (own transaction or a caller's client; rejects without `admitted`; validates with `readFields`; lock from person edits only); export from `index.ts`.

## 4. Finish

- [x] 4.1 If #67 is already built: change its EVD-43 test input from `deals` to `tasks`, keeping the assertion. (Not built; nothing to change.)
- [x] 4.2 `npm run check`.
