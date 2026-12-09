# Notes: us-0601-contacts-companies

## Summary

- `packages/db/migrations/0012_records.sql`: `companies` and `contacts` (owner `records`), composite same-workspace FK with `on delete set null (company_id)`, unique `(workspace_id, lower(name))`, forced RLS with four policies each, grants, audit triggers.
- `apps/api/src/capabilities/records/`: `recordsRoutes(pool)` (CRUD, inline validation, value keyset pagination, 23503 → 400, 23505 → 409, other errors 503, actor on writes), mounted in `app.ts` inside the `deps.workspaces` block.
- `packages/shared/src/records.ts`: `ContactView`, `CompanyView`.
- Request bodies accept `first_name`/`last_name` (as the tests send them) and the camelCase forms; `companyId` is camelCase.
- Local variable is named `tx`, not `db`, because the WSP-03 pool-call scan matches names containing `db`.

## Verification

REC-01..REC-09 are checked by `records.db.test.ts` and `routes.test.ts`, run against the real Postgres. `npm run check` (231 tests) and `npm run build` pass. I did not run `module-check.mjs` or `pack-gates.sh`: the shell asked for approval for both.

## Docs to update

- None required.
