## 1. Reader
- [ ] 1.1 `apps/api/src/capabilities/import/csv.ts`: `parseCsv` with limits, BOM, delimiter and codes (IMP-01..04; test `apps/api/src/capabilities/import/csv.test.ts`)

## 2. Mapping
- [ ] 2.1 `apps/api/src/capabilities/import/templates.ts`: `pipedriveTemplate`, `hubspotTemplate`, `detectTemplate` (IMP-05..07; test `apps/api/src/capabilities/import/templates.test.ts`)
- [ ] 2.2 `apps/api/src/capabilities/import/mapping.ts`: `buildMapping` with overrides, custom targets, unknown columns (IMP-08, IMP-09; test `apps/api/src/capabilities/import/mapping.test.ts`)

## 3. Rows
- [ ] 3.1 `apps/api/src/capabilities/import/rows.ts`: `mapRows` with `RowError` collection (IMP-10..12; test `apps/api/src/capabilities/import/rows.test.ts`)
- [ ] 3.2 `apps/api/src/capabilities/import/index.ts`: export the functions and types above
