## Client
- [ ] `apps/web/src/customisationApi.ts`: `createCustomisationApi` and its types. Test: `apps/web/src/customisationApi.test.ts` (CUS-10).

## Pages
- [ ] `apps/web/src/FieldsSettingsPage.tsx`: `FieldsSettingsPage` with add and delete-with-confirmation. Test: `apps/web/src/FieldsSettingsPage.test.tsx` (CUS-11..14).
- [ ] `apps/web/src/CustomFieldsPanel.tsx`: `CustomFieldsPanel`, mounted in the contact, company and deal detail components. Test: `apps/web/src/CustomFieldsPanel.test.tsx` (CUS-15..17, CUS-19).

## Wiring
- [ ] `Root.tsx`: customisation prop, default client, route `/settings/fields`, pass to the three pages. Test: `apps/web/src/Root.test.tsx` (CUS-18).
- [ ] `WorkspaceHeader.tsx`: "Fields" link for admins (CUS-11).
- [ ] Update existing page and header tests to pass the stub and the new link.
