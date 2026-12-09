# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [ ] 1.1 `apps/web/src/AuditPage.test.tsx` with an injected API client: `WSP-90 events are listed with their actor`, `WSP-90 a person who left shows as a former member`, `WSP-91 choosing a filter refetches and updates the URL`, `WSP-91 opening a filtered URL applies its filters`, `WSP-92 load more appends the next page`, `WSP-92 a failed load more keeps the rows shown`, `WSP-93 a member gets the admins-only message`, `WSP-94 an API failure shows an error and no stale rows`, `WSP-94 no matching events`.
- [ ] 1.2 New `apps/web/src/WorkspaceHeader.test.tsx`: `WSP-93 the header shows the Audit log link to admins only` (no link for a member or viewer; link to `/audit` for an admin).
- [ ] 1.3 `apps/web/src/api.test.ts` (#5's file; add the case, existing cases unchanged): `WSP-91 the audit client call builds the query and never throws`.

## 2. Web (`apps/web/src/`)

- [ ] 2.1 `auditEvents(query)` in `api.ts` using `AuditEventView` from `@mycrm/shared`.
- [ ] 2.2 `AuditPage.tsx`: filter bar, table, load more, states.
- [ ] 2.3 `Root.tsx` route `/audit`; "Audit log" link for admins in `WorkspaceHeader.tsx`; `.table` rule in `styles.css`.

## 3. Finish

- [ ] 3.1 Run `npm run check` and `npm run build`; fix every failure.
