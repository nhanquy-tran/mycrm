# Notes

## Summary

- Migration `0031_autonomy_settings.sql`: table, checks (including the `external_send` cap), RLS, policies, grants, audit trigger.
- `packages/shared`: `ACTION_CLASSES`, `AUTONOMY_LEVELS`, `DEFAULT_AUTONOMY`, `PLAN_MAX_EXTERNAL_SEND`.
- `decisions` capability: `admit` (one statement for tenant, role and level; fails closed) and `GET`/`PUT /settings/autonomy`, wired in `app.ts`.
- `main.ts` needs no change: the routes take the workspaces pool, as `recordsRoutes` does.
- Verified by the DEC-01..DEC-09 tests; `npm run check` (including the database tests against a migrated Postgres) and `npm run build` pass.
- `pack-gates.sh` could not be run in this session (command not permitted); `module-check.mjs` was run.

## Docs to update

None.
