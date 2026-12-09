Story: US-0501
Feature: F-05
Implements #68
Depends on: #64, #59
Touches: evidence, records, packages/shared/src/index.ts, apps/api/src/app.ts, apps/web/src/api.ts, apps/web/src/ContactsPage.tsx, apps/web/src/CompaniesPage.tsx

# Source popover: show quote, model, time and confidence for any AI value

## Why

US-0501: a member must check any AI-written value in one click. #64 stores the evidence but nothing reads it over HTTP and no page shows it. This change adds the read route and a "Why?" popover on the contact and company detail pages.

## What changes

- `evidenceRoutes(pool, store)` (store defaults to the #64 Postgres store; see design): `GET /evidence/value?recordTable=&recordId=&field=` returns the newest ledger value for that record field as `FieldEvidenceView`, or `null`, using the #64 evidence store. Mounted in `apps/api/src/app.ts`.
- `FieldEvidenceView` in `@mycrm/shared`: `value`, `quote`, `model`, `task`, sourceType, `confidence`, createdAt.
- `createEvidenceApi` in `apps/web/src/api.ts`: typed call to the route, ok/error result, never throws.
- `SourcePopover`: a "Why?" button beside each scalar field on the contact (firstName, lastName, `email`, `phone`, `title`) and company (`name`, `domain`) detail views (#59). It shows the quote, model, time and confidence of the AI value, or "No AI source recorded for this value."

## Out of scope

- Value history (US-0503), person edits winning (US-0502), low-confidence review (US-0504).
- Quote highlighting inside the source; opening the source mail or event.
- Any migration or table change; the ledger is #64's.

## Impact

- New: `apps/api/src/capabilities/evidence/routes.ts`, `apps/web/src/SourcePopover.tsx`.
- Changed: `apps/api/src/capabilities/evidence/index.ts`, `apps/api/src/app.ts`, `packages/shared/src/index.ts`, `apps/web/src/api.ts`, `ContactsPage.tsx`, `CompaniesPage.tsx`.
- No new dependency, table or environment variable.
- Order: this change creates `evidence/routes.ts` (`evidenceRoutes`) and its `app.ts` mount; US-0503 (#102) extends that module, so it builds after this one (#64, #59, #68, #102).
