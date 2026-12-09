# Notes: us-0102-role-checks

## Summary

- `roles.ts`: role order, `roleAllows` (unknown role -> false), `requireRole` (carries `requiredRole`), `sessionAndRole` global middleware (skips `PUBLIC_ROUTES` by exact method+path, else `requireSession` then the method-default check, 403 `{error:"forbidden"}`), `assertRoleDeclarations` (throws at app creation when a declared role is below the method default). Exported from the index.
- `app.ts`: mounts `sessionAndRole` with `app.use("*")` first when workspace deps are given; `Deps.routes` (previously never called) is now invoked after the built-in routes, then the declaration check runs.
- `routes.ts`: `GET /me` no longer has its own `requireSession`.
- Verification: `roles.test.ts` covers WSP-50, 51, 53, 54; `roles.db.test.ts` (WSP-52) ran against the real database; `npm run check` and `npm run build` pass (20 files, 84 tests).

## Test concerns

None.

## Docs to update

- None.
