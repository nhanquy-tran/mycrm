Depends on: #173
Touches: memory, apps/api/src/app.ts, apps/api/src/capabilities/memory/index.ts, packages/shared/src/index.ts, apps/web/src/api.ts, apps/web/src/Root.tsx, apps/web/src/ContactsPage.tsx, apps/web/src/CompaniesPage.tsx

# Facts panel on record pages with history and an "as of" date

Story: US-0802
Feature: F-08
Requirement IDs: MEM-20..29

## Why

US-0802: a member must see what the CRM remembers about a person or company, where each fact came from, how sure the AI was, and what was true on an earlier date. ADR-0006 keeps retired facts, so the panel can strike them through with the date instead of hiding them. #173 stores facts but has no read route, so this item adds one read-only route and the panel.

## What changes

- API (capability `memory`): `GET /records/:table/:id/facts` (`factsRoutes`) with optional asOf, backed by `listFactsPage` (keyset page of current and retired facts, with the evidence confidence for AI facts). Read-only; `facts` is never written here.
- Shared: types `FactEntry` and `FactsPage`.
- Web: `FactsApi` in `api.ts`, a `FactsPanel` component, mounted in the contact and company detail views; Root passes a facts client (default: the real one) to the contacts and companies pages, which pass it to their detail views, the same way the evidence client is passed today.

## Out of scope

- Writing, correcting or retiring facts from the UI (US-0803); the deals page; any AI extraction.
- Knowledge-time ("what did we believe on date X"): the picker is valid time only.
- Editing the facts store or its migration.

## Impact

No migration, no new dependency, no new ADR (ADR-0004, 0006 followed).
