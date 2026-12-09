## Docs to update (after merge; builds cannot edit `docs/`)

- `docs/platform-notes.md`: `- import_purge_expired() (#294) is a security-definer function like evidence_delete_for_record: its owner must bypass RLS (forced RLS); it checks rolsuper or rolbypassrls and raises 42501 otherwise. Hosting gate #30 must keep that owner able to bypass RLS.`
- `docs/decisions/README.md`: add the row `| [0014](0014-import-preview-retention.md) | Import preview rows are kept 24 hours, then purged | proposed |`.

## Test concerns

- **IMP-18 (`routes.test.ts`) cannot pass with the admission function on main.** The spec says the dry run calls `admit` for the person with `internal_write`, and the test sets `autonomy_settings.level = 'off'` for that class and expects 403 `not_admitted`. On main `admit` (`apps/api/src/capabilities/decisions/admit.ts`) returns `run` for every person whose role may do the class (`reason: "person"`) and ignores the autonomy level. The refusal is unreachable for a person. Either the test must refuse another way (for example a non-member) or the spec must say how a person is refused. `previewImport` does call `admit` and answers 403 `not_admitted` on any non-`run` decision.
- **IMP-21 (`purge.db.test.ts`) leaks the failing client into the next call.** `failingPool` in `import-kit.test.ts` replaces `client.query` on the pooled client with `Object.assign`, and the client goes back to the shared pool still patched. The next `await purgeExpiredBatches(pool)` (line 34, real pool) reuses that idle client and fails with "failed on ana@acme.com". The kit should restore `query` on release, or wrap clients without mutating them.

## Other notes

- Spec and design disagree on deals whose `company_name` finds no company: the design says it matches a deal with no company, the spec scenario (IMP-15) says it is a `create`. I followed the spec and the test.
- `apps/api/vitest.config.ts` now excludes `import-kit.test.ts` (a shared helper, not a suite), like the other kits.
- Against a real database: IMP-13, 14, 15, 16, 17, 19, 20, 22, 23 and the isolation harness pass; IMP-18 and IMP-21 fail for the reasons above.

## Summary

Migration `0045_import_dry_run.sql` (tables, forced RLS, audit triggers, `import_purge_expired()`), `matchExisting` in entity-resolution, `previewImport` and `readPreview` in `preview.ts`, `purgeExpiredBatches` in `purge.ts` run by the worker job `import-purge`, and `importRoutes` mounted in `app.ts` (11 MiB body limit, `cache-control: no-store`). The `@mycrm/api/import` export was added for the worker.

## Debugging

### IMP-21 `purge.db.test.ts` (verdict: test)
- Root cause: `failingPool` in `import-kit.test.ts` patched `client.query` on the pooled client and never restored it, so the next call on the real pool (line 34 of the test) reused the patched idle client and failed with "failed on ana@acme.com". The stack shows the rejection comes from the kit's patched `query`.
- Change: in `failingPool`, wrap `client.release` to restore the original `query` descriptor before releasing. No assertion changed. `npx vitest run apps/api/src/capabilities/import`: IMP-21 passes.

### IMP-18 `routes.test.ts` (verdict: spec, nothing changed)
- Evidence: `admit` (`decisions/admit.ts`) ends a person's path with `return { decision: "run", level, notify: false, reason: "person" }` for every action class except `external_send`. The autonomy level is read but not applied to a person (ADR-0005: levels govern AI and agent actions). A member with `internal_write` set to `off` gets `run`, so the dry run answers 201 and never 403 `not_admitted`. The viewer is already refused earlier with 403 `forbidden`, and a non-member has no session, so `not_admitted` is unreachable through the route.
- The code follows the spec text (calls `admit`, answers 403 `not_admitted` on any non-`run`). Passing the test would need `admit` to apply autonomy levels to people (a behaviour change used everywhere) or a different refusal cause. Neither is a debugger fix.
- Question for the spec: should an `internal_write` level of `off` refuse a person's own dry run? If yes, `admit` must say so for people. If no, IMP-18 should drop the level-`off` refusal and the `not_admitted` step, or refuse by another reachable cause.
