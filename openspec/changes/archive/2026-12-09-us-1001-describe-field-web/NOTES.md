## Summary
- `apps/web/src/customisationApi.ts`: `describeField` posts `{ sentence }` to `/api/customisation/fields/describe`; 201 returns `{ id, summary }`; each failing status and a thrown fetch map to a plain message (no response text). Verified by CUS-40.
- `apps/web/src/FieldsSettingsPage.tsx`: `DescribeFieldForm` above the add form, admin view only (CUS-41). Trims, refuses blank, `maxLength` 500, button disabled while pending (CUS-42). Success shows the summary as text with a link to `/inbox` and clears the box (CUS-43). Failure shows an alert, keeps the text, and typing clears it (CUS-44).
- `npm run check` and `npm run build` pass.

## Docs to update
- None.
