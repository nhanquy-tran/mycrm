## 1. Client
- [ ] 1.1 `apps/web/src/importApi.ts`: `ImportApi`, `createImportApi` (dryRun, apply, undo), message map, runtime shape checks
- [ ] 1.2 `readCsvHeader` in the same file

## 2. Page and wiring
- [ ] 2.1 `apps/web/src/ImportPage.tsx`: choose, map, preview, result and undo confirmation
- [ ] 2.2 `Root.tsx`: route `/settings/import` and an `importApi` prop; `WorkspaceHeader.tsx`: Import link

## 3. Tests (named in the spec)
- [ ] 3.1 `apps/web/src/importApi.test.ts` (IMP-47)
- [ ] 3.2 `apps/web/src/ImportPage.test.tsx` (IMP-48 to IMP-56)
