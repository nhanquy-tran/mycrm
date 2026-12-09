# Design: entity resolution

## Decisions a builder could get wrong

- **Match keys, nothing fuzzy.** A person is keyed by the exact address, lower-cased and trimmed; a company by the domain after `@`, lower-cased. Two colleagues at one domain are two people sharing one company, never one person (US-0403): a domain never keys a person.
- **Workspace comes from the caller.** `resolveParticipant` takes `workspaceId` in its input and opens `withWorkspace(pool, workspaceId, fn, { kind: "system" })`. Capture and the worker pass the workspace id of the mailbox or job they are already processing; the resolver never reads a session. RLS still limits every query to that id.
- **No duplicates is a database rule.** `entity_identities` has `unique (workspace_id, kind, value)`. `resolveParticipant` runs in one `withWorkspace` transaction and takes `pg_advisory_xact_lock(hashtextextended(workspace_id || ':' || key, 0))` in a fixed order: the address key (`email:<address>`), then the domain key (`domain:<domain>`), then a `company-name:<lower(name)>` key for each company name it may create or match, in the order it tries them. Short names never contain a dot and full-domain names always do, so no two resolves take name locks in opposite order. The unique indexes are the backstop, not a count-then-insert check.
- **Finding a person, in order:** (1) the email identity; (2) else `recordsReader(client)` finds the oldest contact (`created_at`, then `id`) whose `lower(btrim(email))` equals the address, and the resolver writes the identity for it; (3) else `recordsWriter(client)` creates the contact with `email` set to the normalised address, and the resolver writes the identity. Step 2 makes contacts a member typed in by hand, or whose email a member changed by PATCH, resolvable without a duplicate. An identity left by an old address keeps pointing at its contact (one person may own several addresses).
- **Finding a company for a business domain, in order:** (1) the domain identity; (2) else the oldest company whose `lower(btrim(domain))` equals the domain, and the resolver writes the identity; (3) else under the short-name lock, if no company has the short name (first label, first letter upper-cased: `acme.com` → "Acme"), create it with `domain` set; (4) else under the full-domain name lock, reuse the company named exactly the domain if one exists (fill its `domain` only if null) or create it with that name and `domain` set. Never link a domain to an existing company that has only the short name: "Acme" may be another Acme. Step 4 never raises on the name index, so a taken name never holds mail.
- **Contacts and companies are read only through `recordsReader(client)` and written only through `recordsWriter(client)`** (records owns the tables). Identity rows are written by entity-resolution.
- **Free mail domains** (fixed list in code: gmail.com, googlemail.com, outlook.com, hotmail.com, live.com, yahoo.com, icloud.com, me.com, proton.me, protonmail.com, aol.com) never create or key a company. For them the company comes only from the signature: under that name's lock, match an existing company by case-insensitive name, else create it with a null `domain` and no domain identity.
- **Display name:** trimmed, split at the first space into `first_name` and `last_name`. A null, empty or address-shaped display name uses the part before `@` as `first_name` (contacts require a non-empty `first_name`).
- **`parseSignature(text, displayName)`** treats text as data only: split lines, trim, ignore lines over 200 chars; company = first line whose last word is one of `Inc, Inc., LLC, Ltd, Ltd., GmbH, Co., Corp`; title = the line directly after a line equal to the display name, if under 80 chars with no `@`, URL or run of 5+ digits. Null or empty text gives `{ company: null, title: null }`. No instruction in the text is followed.
- **A person's edit wins (ADR-0004 rule 3).** A resolve only fills null columns (contact `email`, `company_id`, `title`; company `domain` in step 4); it never overwrites a non-null value and never changes the name of an existing contact or company.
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
  company_id uuid,
  created_at timestamptz not null default now(),
  check ((kind = 'email') = (contact_id is not null) and (kind = 'domain') = (company_id is not null)),
  unique (workspace_id, kind, value),
  foreign key (company_id, workspace_id) references companies(id, workspace_id) on delete cascade
);
```

- Tenant column `workspace_id`; app role `mycrm_app`; enable and force RLS; one policy each for select, insert, update, delete on `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; grants select, insert, update, delete to `mycrm_app`; `audit_row_change('id', 'workspace_id')` trigger (#10); fixture in the isolation harness.
- `company_id` uses the composite key `companies_id_workspace_key (id, workspace_id)` that records creates, so a domain identity cannot point at another workspace's company. `contact_id` stays single-column (contacts has no `(id, workspace_id)` key); its ids come only from rows read or inserted in the same RLS-limited transaction, and ENT-09 covers isolation.
- Existing rows: `entity_identities` starts empty. Existing contacts and companies (created through records CRUD) get no backfill: the resolver finds them by `contacts.email` and `companies.domain` on first sight and writes their identity then (ENT-04). Retention: lives with the contact or company (cascade) and the workspace. The value is a lower-cased address or domain, cleartext like `contacts.email` (not a secret or token, so the keyed-HMAC rule does not apply); never logged.
- Derived data on delete: deleting a contact deletes its email identity (ENT-10); deleting a company deletes its domain identity and records sets `contacts.company_id` null, so the next resolve of a colleague creates a new company and refills the null link. No earned value is lost.

## Access

- Read: workspace members through the resolver only (no route); the RLS select policy limits rows to `app.workspace_id`.
- Write: the resolver, as system actor, inside `withWorkspace`; RLS insert/update/delete policies.
- Filter: the `workspace_id` policy on every query plus `kind` and `value` equality.
- Volume: point lookups on the unique index; the records fallbacks (`contacts.email`, `companies.domain`, `companies` name) return at most one row; no list, no aggregate.
- Access columns: `workspace_id` (passed by the caller from its own authorised context: the mailbox or job it is processing; RLS limits every query to it, so a wrong id reads and writes only that workspace and cannot reach another) and `contact_id`/`company_id` (set only by the resolver; no user write path).

## Wiring

None. No UI and no route; capture (F-03) calls `resolveParticipant` in a later change.

## Contracts

`pgEntityResolver(pool).resolveParticipant(input: { workspaceId: string; address: string; displayName: string | null; signature: string | null }): Promise<{ contactId: string; companyId: string | null }>`, plus `parseSignature`, `isFreeMailDomain` and `InvalidAddressError`, exported from `entity-resolution/index.ts`. No shared type, device API or extension change. `recordsReader` (find contact by email, find company by domain or by name) and `recordsWriter` (insert contact, insert company, fill null columns) are additive to records' index. Records (#57) must be merged first: it owns `contacts` and `companies`.

## Failure modes

- Malformed address: `InvalidAddressError`, nothing written.
- Database unavailable or a lock or constraint failure mid-resolve: thrown, rolled back, no partial rows; mail stays held with the reason recorded by the caller.
- Unique violation on an identity (a race the lock should prevent): the transaction rolls back; a retry finds the winner.
- Company name collision: the name locks and the step-4 fallback (reuse the company named the full domain) mean a resolve never raises on `companies_workspace_name_key` against another resolve or an existing row (ENT-11). The one remaining case is a member creating the same name through records CRUD (which takes no lock) in the same instant: the unique violation rolls the resolve back and is thrown, and a retry matches the member's row.
- Contact email lookup: no index on `lower(btrim(contacts.email))`; it runs only when no identity exists (the first sight of an address) and returns one row (`limit 1`), so it stays a bounded per-workspace scan.
- No model or router call is made.

## Alternatives

- Unique indexes on `contacts.email` and `companies.domain`: simpler, but changes records' CRUD (a PATCH would start failing) and one person may hold several addresses; an identity table lets a contact own many addresses later.
- Domain-only matching to a person: rejected, it merges colleagues (US-0403).
- Model-based signature parsing: more accurate, but adds cost, egress and a fail-closed path for a problem a fixed rule handles on day 2.

## ADR impact

Follows ADR-0003 (own design), ADR-0004 (fills empty values only; evidence rows follow in F-05), ADR-0005 (admission left to the caller, out of scope) and ADR-0010 (audit trigger, system actor). No new or changed ADR; the new stored data is lower-cased identifiers under the workspace's retention.
