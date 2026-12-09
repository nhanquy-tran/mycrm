Story: US-0401
Feature: F-04
Implements #73
Depends on: #57
Touches: entity-resolution, apps/api/src/capabilities/records, packages/db/migrations

# Entity resolution: people and companies from address, domain and signature

## Why

US-0401: a member should never clean up the CRM. When mail names a sender or recipient, the CRM must find the matching person and company, or create them once, without duplicates. Capture (F-03) and later sync will call this resolver; nothing in this change reads mail itself.

## What changes

- New capability `entity-resolution` with migration `NNNN_entity_identities.sql` (`NNNN` = next free number on main): table `entity_identities` (owner: entity-resolution) mapping a normalised email address to a contact and a normalised domain to a company, unique per workspace, forced RLS, ADR-0010 audit trigger.
- `pgEntityResolver(pool).resolveParticipant({ workspaceId, address, displayName, signature })` returns `{ contactId, companyId }`: it reuses an identity, else a contact or company a member already created (matched by `contacts.email` or `companies.domain`), else creates them with `email` and `domain` set, in one transaction, under per-address, per-domain and per-company-name locks.
- `parseSignature(text)` (pure, deterministic, no model) reads a company name and a title from a signature; `isFreeMailDomain(domain)` keeps gmail.com-style domains from becoming companies.
- `recordsReader(client)` and `recordsWriter(client)` added to `apps/api/src/capabilities/records/index.ts` so entity-resolution never reads or writes `contacts` or `companies` directly (rule 9).

## Out of scope

- Merge suggestions and scores (US-0402); merging existing duplicates.
- Evidence rows for resolved values (F-05) and the admission call for AI/agent callers (ADR-0005): the caller (capture) owns both; this resolver runs as actor kind `system`.
- Reading mail, sync, any HTTP route or UI; model-based matching.
- Phone-number and name-only matching.

## Impact

- New: `packages/db/migrations/NNNN_entity_identities.sql`, `apps/api/src/capabilities/entity-resolution/`.
- Changed: `apps/api/src/capabilities/records/index.ts` (export `recordsReader` and `recordsWriter`). No `app.ts`, `main.ts` or shared-index edit.
