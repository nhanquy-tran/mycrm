## Purpose

Entity resolution turns the addresses, domains and signatures found in mail into the right person and company records, creating each once so a member never merges duplicates by hand.

## ADDED Requirements

### Requirement: ENT-20 Colleagues at one domain are blocked from merging
`colleagueGuard(addressesA, addressesB)` SHALL return `{ blocked: true, reason: "colleagues" }` when the normalised address sets share no address and an address in each set has the same domain, including free-mail domains, and MUST return `{ blocked: false }` when the sets share an address, share no domain or either is empty.

#### Scenario: ENT-20 two contacts at one domain with different addresses are blocked
- **GIVEN** contact A with `Ana@Acme.com` and contact B with `bob@acme.com ` and `bob@home.net`
- **WHEN** `colleagueGuard` runs on the two address lists
- **THEN** it returns `{ blocked: true, reason: "colleagues" }`, and the same for `a@gmail.com` against `b@gmail.com`
- Test file: `apps/api/src/capabilities/entity-resolution/colleague-guard.test.ts`

#### Scenario: ENT-20 a shared address, no shared domain or an empty list is not blocked
- **GIVEN** lists `[ana@acme.com]` and `[ana@acme.com, ana@home.net]`; lists `[a@acme.com]` and `[b@other.org]`; lists `[a@acme.com]` and `[]`
- **WHEN** `colleagueGuard` runs on each pair
- **THEN** each returns `{ blocked: false }`
- Test file: `apps/api/src/capabilities/entity-resolution/colleague-guard.test.ts`

### Requirement: ENT-21 The guard fails closed on unreadable addresses
`colleagueGuard` SHALL return `{ blocked: true, reason: "invalid_address" }` when any address has no single `@` or an empty local or domain part, and MUST NOT throw.

#### Scenario: ENT-21 a malformed address blocks and does not throw
- **GIVEN** lists `[ana@acme.com]` and `["not-an-address"]`
- **WHEN** `colleagueGuard` runs
- **THEN** it returns `{ blocked: true, reason: "invalid_address" }`
- Test file: `apps/api/src/capabilities/entity-resolution/colleague-guard.test.ts`

### Requirement: ENT-22 A display name never keys a person
`resolveParticipant` SHALL create a separate contact for each distinct address even when two addresses at one domain carry the same display name, and MUST NOT reuse a contact because its name or company matches.

#### Scenario: ENT-22 two colleagues with the same display name stay two contacts
- **GIVEN** workspace A with a member-made contact "Sam Lee" with email `sam@acme.com`
- **WHEN** `resolveParticipant` runs for `sam.lee@acme.com` with display name `Sam Lee`
- **THEN** it returns a new `contactId` different from the member's, the workspace has two contacts, and both have the same `company_id`
- Test file: `apps/api/src/capabilities/entity-resolution/colleagues.test.ts`

### Requirement: ENT-23 A contact without an email is never claimed by a colleague
A member-made contact with a null email at a company SHALL stay untouched when a new address at that company's domain resolves.

#### Scenario: ENT-23 a hand-made contact with no email is not reused for a colleague address
- **GIVEN** workspace A with company "Acme" (domain `acme.com`) and a contact "Ana" with null email and that `company_id`
- **WHEN** `resolveParticipant` runs for `ana@acme.com` with display name `Ana`
- **THEN** a new contact is created with that email, Ana's original contact still has a null email, and the workspace has two contacts
- Test file: `apps/api/src/capabilities/entity-resolution/colleagues.test.ts`

### Requirement: ENT-24 Concurrent colleagues stay two people at one company
Concurrent resolves of two new addresses at one new business domain SHALL leave two contacts and one company.

#### Scenario: ENT-24 two concurrent colleague resolves leave two contacts and one company
- **GIVEN** workspace A with nothing at `fresh.com`
- **WHEN** `resolveParticipant` runs concurrently for `a@fresh.com` and `b@fresh.com`
- **THEN** two distinct contacts and one company with domain `fresh.com` exist, and both contacts have that company
- Test file: `apps/api/src/capabilities/entity-resolution/colleagues.test.ts`
