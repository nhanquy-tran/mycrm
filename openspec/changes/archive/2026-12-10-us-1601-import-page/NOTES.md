## Docs to update (after merge; builds cannot edit `docs/`)

- Feature map: the completion review marks the F-16 import item built when #297 is merged (no edit in this PR).

## Test concerns

- `apps/web/src/ImportPage.test.tsx` IMP-49 (line 129) throws `TypeError: Cannot redefine property: arrayBuffer` before it reaches the page. The `csvFile()` helper (line 57) already defines `arrayBuffer` with `Object.defineProperty` (non-configurable), and the test defines it again on the same file. Fix in the test: pass `configurable: true` in the helper, or build the `big` file without `csvFile()`. `ImportPage` already refuses a file over 10,485,760 bytes before reading it, but this scenario cannot run to show that. I did not change the test or work around it.

## Summary

- `importApi.ts`: `createImportApi` (dryRun, apply, undo; every failure is a result, fixed messages, runtime shape checks) and `readCsvHeader`.
- `ImportPage.tsx`: file check (10 MB, UTF-8), object and template, custom mapping, preview, apply (once), result, admin-only undo with confirmation. Viewers get the refusal text.
- `Root.tsx`: route `/settings/import` and `importApi` prop. `WorkspaceHeader.tsx`: "Import" link for members and admins.
- Verified: IMP-47, 48, 50 to 56 pass. IMP-49 is blocked by the test concern above.

## Debugging

- **IMP-49 too large and not UTF-8** (`apps/web/src/ImportPage.test.tsx`)
  - Root cause: `csvFile()` defined `arrayBuffer` with `Object.defineProperty` and no `configurable`, so it was non-configurable. The test then redefined it on the same file (line 129) and threw `TypeError: Cannot redefine property: arrayBuffer` before reaching the page.
  - Evidence: `.factory/tmp/green.log` and `check.log` show the throw at line 129:12. The other 9 tests passed. The developer's `## Test concerns` named the same cause.
  - Verdict: test. The page code is right (it refuses a file over 10,485,760 bytes before reading it).
  - Change: added `configurable: true` to the `arrayBuffer` descriptor in `csvFile()`. No assertion changed.
  - Result: `npx vitest run apps/web/src/ImportPage.test.tsx` gives 9/9 passing. `npm run check` gives 272 files and 1151 tests passing.
  - Not run: `bash .factory/core/scripts/pack-gates.sh` needed approval that was not granted. The change touches only a test helper, so no module, migration or env rules are affected.
