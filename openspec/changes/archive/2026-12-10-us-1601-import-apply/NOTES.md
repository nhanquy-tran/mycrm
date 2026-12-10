## Docs to update (after merge; builds cannot edit `docs/`)

- `docs/decisions/README.md`: add the row `| [0015](0015-imported-values.md) | Imported values: source kind import, people win, undo data, 30-day retention | proposed |`.
- `docs/decisions/0014-import-preview-retention.md`, Retention: add `Amended by ADR-0015: an applied batch is kept 30 days for undo.`

## Test concerns

I did not change code to work around these; the debugger decides.

- `import/apply-routes.test.ts` IMP-32 (refused admission): sets `autonomy_settings` `internal_write` to `off` and expects 403 `not_admitted`. `admit()` (`decisions/admit.ts`) returns `run` for every person except for `external_send`; autonomy levels govern AI and agent actions (ADR-0005). So a member is never refused. The #294 change dropped the same step (IMP-18). The route and `applyBatch` do guard `decision !== "run"` with 403 `not_admitted`, but the test cannot reach it.
- `import/migration.test.ts` IMP-13 (a #294 test): asserts the policies of `import_batches` and `import_rows` are exactly DELETE, INSERT, SELECT. IMP-25 requires an UPDATE policy on both, so IMP-13 contradicts the new requirement and needs updating.
- `import/apply-migration.test.ts` IMP-25: the `setError` helper calls `withWorkspace(pool, a.ws, ...)` without an actor and updates `import_rows`; the audit trigger raises `audit actor not set`. It needs a person actor as the fourth argument.
- `import/apply-kit.test.ts` is a helper file but matches the test glob, so vitest fails with "No test suite found". Rename it (for example `apply-kit.ts`) or exclude it.

## Summary

Migration `0047_import_apply.sql`; `personEditedFields` (evidence), `applyImportRows` (records), `recordImportApply` (audit), `applyBatch` and `POST /import/batches/:id/apply` (import). IMP-26, 27, 28, 29, 30, 31, 33, 34, 35 and 36 pass against the real database; IMP-25 and IMP-32 are blocked by the test concerns above.

## Debugging

- **apply-kit.test.ts "No test suite found"**: root cause: helper file matches the test glob. Evidence: green.log. Verdict: config. Change: added `**/apply-kit.test.ts` to the exclude list in `apps/api/vitest.config.ts`, as for the other `*-kit.test.ts` helpers.
- **IMP-13 (migration.test.ts)**: root cause: the #294 assertion lists exactly DELETE/INSERT/SELECT policies; IMP-25 now requires UPDATE policies on both tables. Verdict: test. Change: one assertion now expects `["DELETE", "INSERT", "SELECT", "UPDATE"]`.
- **IMP-25 (apply-migration.test.ts)**: root cause: the `setError` helper updates `import_rows` without an actor, and the audit trigger raises `audit actor not set`. Verdict: test. Change: passes `{ kind: "person", id: a.member.user }` as the actor of `withWorkspace`.
- **IMP-32 (apply-routes.test.ts)**: root cause: `admit()` returns `run` for any allowed person without reading the stored level (DEC-04: "an allowed person gets `run`"; ADR-0005: levels govern AI and agents). The scenario sets `internal_write` to `off` for a member and expects 403 `not_admitted`. Verdict: **spec**. Nothing changed; the IMP-32 requirement contradicts DEC-04 in `openspec/specs/decisions/spec.md`.
  Question for the spec writer: should a person's `internal_write` be refused when the level is `off` (changes `admit` and DEC-04 for every person action), or should IMP-32 drop the `off` step and cover `not_admitted` another way (for example an injected admission that refuses)? The route and `applyBatch` already answer 403 `not_admitted` when `admit` does not return `run`.

## Arbitration (issue #295, lead)
- IMP-32: the refused-admission step is dropped from the scenario and the test (same as IMP-18 in #294); the route keeps its `not_admitted` handling. `admit()` runs every role-allowed person action except `external_send` (ADR-0005).
