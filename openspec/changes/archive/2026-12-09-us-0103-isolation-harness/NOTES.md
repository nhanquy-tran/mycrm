# Notes

## Summary
- `packages/db/src/testing/harness.ts`: catalog reader (tenant tables from `pg_class`/`pg_attribute`), catalog checks (rls enabled/forced, policy per granted command incl. column grants, owner, role attributes), behaviour checks (select, insert, update, delete, move, unset/empty) as `mycrm_app` inside a rolled-back transaction with savepoints, and the reasoned allowlist.
- `packages/db/src/testing/database-url.ts`: throws "DATABASE_URL is required in CI", skips locally.
- Verified by `isolation.db.test.ts`, `harness.db.test.ts` and `database-url.test.ts` (WSP-60..67), run against the real Postgres; `npm run check` passes.
- Tenant discovery reads `pg_attribute` rather than `information_schema.columns` (same result, and it is not filtered by privileges).

## Docs to update
- None.
