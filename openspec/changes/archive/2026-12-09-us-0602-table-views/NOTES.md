# Notes: us-0602-table-views

## Summary

- Migration `0024_saved_views.sql`: `saved_views` (owner `records`), unique index on trimmed lower name, forced RLS on workspace and `app.actor_id`, grants, audit trigger.
- `records/views.ts`: `parseTableFilters`, `GET /records/table/:entity`, `GET/POST /records/views`, `PATCH/DELETE /records/views/:id`. Views handlers always set the actor; the table query does not.
- Contact and company mappers and columns moved from `routes.ts` to `helpers.ts`, and deal ones exported from `deals.ts`, so `views.ts` reuses them without an import cycle. No behaviour change.
- Web: `createViewsApi` in `api.ts`, `ViewsPage` at `/views` (Root route), "Views" header link.
- Verified: `npm run check` (453 tests, including the database tests against the migrated Postgres) and `npm run build` pass. REC-50..53 by the api tests, REC-54 by `ViewsPage.test.tsx`.
- Not run: `module-check.mjs` and `pack-gates.sh` were refused by the sandbox in this session.

## Docs to update

- `docs/platform-notes.md`: none needed.
- Retention for the PR body: a view lives until its member deletes it, the member is deleted, or the workspace is deleted.
