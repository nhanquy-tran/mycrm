# Design: entity resolution

## Decisions a builder could get wrong

- **Match keys, nothing fuzzy.** A person is keyed by the exact address, lower-cased and trimmed; a company by the domain after `@`, lower-cased. Two colleagues at one domain are two people sharing one company, never one person (US-0403): a domain never keys a person.
- **No duplicates is a database rule.** `entity_identities` has `unique (workspace_id, kind, value)`. `resolveParticipant` runs in one `withWorkspace` transaction (actor `{ kind: "system" }`), takes `pg_advisory_xact_lock(hashtextextended(workspace_id || kind || value, 0))` for the address key, then the domain key (always this order), then select-or-insert. The unique index is the backstop, not a count-then-insert check.
- **Contacts and companies are written only through `recordsWriter(client)`** (records owns the tables). Identity rows are written by entity-resolution.
- **Free mail domains** (fixed list in code: gmail.com, googlemail.com, outlook.com, hotmail.com, live.com, yahoo.com, icloud.com, me.com, proton.me, protonmail.com, aol.com) never create or key a company. For them the company comes only from the signature, matched by case-insensitive name, created when absent, with no domain identity.
- **Company name from a domain** is the first label with its first letter upper-cased (`acme.com` → `Acme`). If a company of that name already exists (companies are unique by `lower(name)`), the full domain is the name (`acme.com`); never link a domain to an existing same-name company.
- **Display name:** trimmed, split at the first space into `first_name` and `last_name`. A null, empty or address-shaped display name uses the part before `@` as `first_name` (contacts require a non-empty `first_name`).
- **`parseSignature(text, displayName)`** treats text as data only: split lines, trim, ignore lines over 200 chars; company = first line ending in a word `Inc`, `Inc.`, `LLC`, `Ltd`, `Ltd.`, `GmbH`, `Co.` or `Corp`; title = the line directly after a line equal to the display name, if under 80 chars with no `@`, URL or run of 5+ digits. Null or empty text gives `{ company: null, title: null }`. No instruction in the text is followed.
- **A person's edit wins (ADR-0004 rule 3).** A resolve only fills null columns (`company_id`, `title`); it never overwrites a non-null value and never changes the name of an existing contact.
- **Malformed address** (not exactly one `@`, empty local or domain part, over 254 chars) throws `InvalidAddressError` before any query; the caller decides (capture holds the mail and must not retry forever).
- A database error propagates as a thrown error; the single transaction rolls back, so no contact exists without its identity row. The caller keeps the mail held (fail closed).

## Data model

```sql
-- owner: entity-resolution
create table entity_identities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('email', 'domain')),
  value text not null check (value = lower(btrim(value)) and length(value) > 0),
  contact_id uuid references contacts(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  created_at timestamptz not null default now(),
  check ((kind = 'email') = (contact_id is not null) and (kind = 'domain') = (company_id is not null)),
  unique (workspace_id, kind, value)
);
```

- Tenant column `workspace_id`; app role `mycrm_app`; enable and force RLS; one policy each for select, insert, update, delete on `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; grants select, insert, update, delete to `mycrm_app`; `audit_row_change('id', 'workspace_id')` trigger (#10); fixture in the isolation harness.
- The single-column FKs are not workspace-composite (contacts has no `(id, workspace_id)` key); ids come only from rows inserted in the same transaction, and ENT-09 covers isolation.
- Existing rows: none. Retention: lives with the contact or company (cascade) and the workspace. The value is a lower-cased address or domain, cleartext like `contacts.email` (not a secret or token, so the keyed-HMAC rule does not apply); never logged.
- Derived data on delete: deleting a contact deletes its email identity (ENT-10); deleting a company deletes its domain identity and records sets `contacts.company_id` null, so the next resolve of a colleague creates a new company and refills the null link. No earned value is lost.

## Access

- Read: workspace members through the resolver only (no route); the RLS select policy limits rows to `app.workspace_id`.
- Write: the resolver, as system actor, inside `withWorkspace`; RLS insert/update/delete policies.
- Filter: the `workspace_id` policy on every query plus `kind` and `value` equality.
- Volume: point lookups on the unique index; no list, no aggregate.
- Access columns: `workspace_id` (from the session context, never an argument) and `contact_id`/`company_id` (set only by the resolver; no user write path).

## Wiring

None. No UI and no route; capture (F-03) calls `resolveParticipant` in a later change.

## Contracts

`resolveParticipant(input: { address: string; displayName: string | null; signature: string | null }): Promise<{ contactId: string; companyId: string | null }>`, plus `parseSignature`, `isFreeMailDomain` and `InvalidAddressError`, exported from `entity-resolution/index.ts`. No shared type, device API or extension change. `recordsWriter` is additive to records' index. Records (#57) must be merged first: it owns `contacts` and `companies`.

## Failure modes

- Malformed address: `InvalidAddressError`, nothing written.
- Database unavailable or a lock or constraint failure mid-resolve: thrown, rolled back, no partial rows; mail stays held with the reason recorded by the caller.
- Unique violation on an identity (a race the lock should prevent): the transaction rolls back; a retry finds the winner.
- No model or router call is made.

## Alternatives

- Unique indexes on `contacts.email` and `companies.domain`: simpler, but changes records' CRUD (a PATCH would start failing) and one person may hold several addresses; an identity table lets a contact own many addresses later.
- Domain-only matching to a person: rejected, it merges colleagues (US-0403).
- Model-based signature parsing: more accurate, but adds cost, egress and a fail-closed path for a problem a fixed rule handles on day 2.

## ADR impact

Follows ADR-0003 (own design), ADR-0004 (fills empty values only; evidence rows follow in F-05), ADR-0005 (admission left to the caller, out of scope) and ADR-0010 (audit trigger, system actor). No new or changed ADR; the new stored data is lower-cased identifiers under the workspace's retention.
