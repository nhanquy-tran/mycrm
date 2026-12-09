## Summary

- `customisationApi.ts`: client for `/api/customisation` (CUS-10, test passes).
- `FieldsSettingsPage.tsx`: admin-only tabs, list, add form, delete with typed key (CUS-12..14 pass; CUS-11 see concern 1).
- `CustomFieldsPanel.tsx`: per-record panel, edit/clear by type, failure states (CUS-16, 17, 19 pass).
- `Root.tsx` routes `/settings/fields` and passes one client (CUS-18 passes); `WorkspaceHeader.tsx` shows "Fields" to admins.
- The three page components take an optional `customisation` prop (the panel shows only when given), so existing page tests, which I cannot edit, pass unchanged. Root always supplies it.

## Test concerns

1. `FieldsSettingsPage.test.tsx` CUS-11: the `def()` helper sets `label` equal to `key` (`tier`), then `findByText("tier")` expects one element. The page must show both label and key (CUS-12 requires `Tier` and `tier` as separate elements), so two cells read `tier` and the query throws "multiple elements". Fix the test (use a label such as `Tier`, or `findAllByText`).
2. `CustomFieldsPanel.test.tsx` CUS-15: `screen.findByText("Acme Corp")` on `/companies/:id` matches both the existing `<h1>` and the Name `<dd>` of the company detail already on main, so it throws. Use `findByRole("heading", ...)` or `findAllByText`.
3. `FieldsSettingsPage.test.tsx` line 28 fails typecheck (TS7053): in `stub`, `createField: vi.fn(async (input) => ...)` leaves `input` as `any`, so `store[input.object]` cannot index `Store`. Annotate `input: NewField`. This will fail `npm run check` until fixed.
4. Unrelated and not caused by this change: `SourcePopover.test.tsx` EVD-57 "a failed load shows Retry" fails (alert shown with no Retry button inside it); I did not touch `SourcePopover.tsx`.

## Debugging

Verdict for all four: test. No code changed. `npm run check` passes (150 files, 662 tests).

1. **CUS-11 (`FieldsSettingsPage.test.tsx`)**: `def()` sets label = key = `tier`, so the table has two `tier` cells and `findByText` throws. Evidence: gate log "Found multiple elements with the text: tier". The page must show label and key separately (CUS-12). Change: `findByText("tier")` became `(await findAllByText("tier")).length > 0`.
2. **CUS-15 (`CustomFieldsPanel.test.tsx`)**: on the company and deal pages the name sits in both the `<h1>` and the Facts/Name `<dd>`. Evidence: gate log shows both nodes. Change: three queries (`Acme Corp` once, `Big renewal` twice) now use `findByRole`/`getByRole("heading", { name })`.
3. **TS7053 (`FieldsSettingsPage.test.tsx:28`)**: `input` in `createField: vi.fn(async (input) => ...)` was implicitly `any`. Change: annotated as `Parameters<CustomisationApi["createField"]>[0]`.
4. **EVD-57 (`SourcePopover.test.tsx`)**: concern 4 above was wrong, this change did cause it. The test renders `Root` without `customisation`, so the default client calls `fetch`, which fails in jsdom. The new custom fields panel then shows its own `role="alert"` ("Something went wrong"), and `findByRole("alert")` returned that one, which has no Retry button. The panel's failure alert is spec'd (CUS-15). Change: `open()` passes a stub `customisation` whose reads succeed with no fields. No assertion changed.

## Docs to update

- `docs/architecture.md`: under web pages add "`/settings/fields`: custom field settings (admin); custom fields panel on contact, company and deal pages".

## Open point

- The issue says "rename"; #184 allows none. A follow-up with a label-edit route would add it.
