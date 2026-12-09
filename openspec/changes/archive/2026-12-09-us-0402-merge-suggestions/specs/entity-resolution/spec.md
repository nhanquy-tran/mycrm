## Purpose

Entity resolution turns the addresses, domains and signatures found in mail into the right person and company records, creating each once, and proposes merges for contacts that look alike so a member decides in one click.

## ADDED Requirements

### Requirement: ENT-30 Suggestion table with forced RLS and audit
The database SHALL have a `merge_suggestions` table with a `workspace_id` tenant column, row-level security enabled and forced, policies for select, insert, update and delete for `mycrm_app`, grants, the ADR-0010 audit trigger, `check (contact_a < contact_b)` and a unique key on `(workspace_id, contact_a, contact_b)`.

#### Scenario: ENT-30 migration creates the suggestion table with forced RLS, grants, audit trigger and pair key
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class`, `has_table_privilege('mycrm_app', ...)`, the audit coverage check, the constraints and the unique index
- **THEN** RLS is enabled and forced, `mycrm_app` has the four privileges, the table has its audit trigger, and inserting a pair with `contact_a` not below `contact_b`, or the same pair twice, fails
- Test file: `apps/api/src/capabilities/entity-resolution/merge-migration.test.ts`

### Requirement: ENT-31 Scan suggests likely duplicates with a reason and score
A scan SHALL insert one pending suggestion per unordered contact pair that matches a rule, with the highest-scoring rule winning: same normalised email 95 `same_email`, same normalised name and same non-null company 90 `same_name_same_company`, same normalised name and the same non-free email domain 80 `same_name_same_domain`, same phone of at least 7 digits 60 `same_phone`.

#### Scenario: ENT-31 four duplicate pairs get their reasons and scores
- **GIVEN** workspace A with pairs: two contacts with email `a@x.com` and ` A@X.com `; `Ana Lopez` and `ana  lopez` in one company; `Bo Kim` with `bo@acme.com` and `Bo Kim` with `bkim@acme.com` in no company; two contacts with phone `+1 (555) 010-2030` and `5550102030` and different names
- **WHEN** a scan runs
- **THEN** four pending suggestions exist with (95, `same_email`), (90, `same_name_same_company`), (80, `same_name_same_domain`) and (60, `same_phone`), and a pair that matches two rules keeps only the higher score
- Test file: `apps/api/src/capabilities/entity-resolution/merge-scan.test.ts`

### Requirement: ENT-32 Colleagues and empty fields never match
A scan MUST NOT suggest a pair that only shares an email domain, a first name, a free-mail domain or empty fields (US-0403).

#### Scenario: ENT-32 colleagues and empty fields produce no suggestion
- **GIVEN** workspace A with `Ana Lopez` and `Bob Ray` both at `acme.com`, two `Sam Poe` contacts at `gmail.com` and `yahoo.com` with no company, and two contacts with null email, null phone and different names
- **WHEN** a scan runs
- **THEN** it creates no suggestion and answers `created` 0
- Test file: `apps/api/src/capabilities/entity-resolution/merge-scan.test.ts`

### Requirement: ENT-33 Scans are idempotent and a rejection sticks
A pair already stored in any status SHALL NOT be inserted again, including by concurrent scans, a scan MUST NOT change an existing suggestion, and stored pairs MUST NOT stop a scan from reaching newer duplicates.

#### Scenario: ENT-33 a repeated or concurrent scan leaves one row per pair
- **GIVEN** workspace A with one duplicate pair
- **WHEN** two scans run concurrently, then a third runs
- **THEN** exactly one suggestion exists for the pair and the scans together report `created` 1
- Test file: `apps/api/src/capabilities/entity-resolution/merge-scan.test.ts`

#### Scenario: ENT-33 rejected pairs are not suggested again and do not hide a new pair
- **GIVEN** 501 duplicate pairs whose suggestions a member rejected (more than one 500-pair page) and one new duplicate pair whose contact ids sort after all of them
- **WHEN** a scan runs again
- **THEN** it answers `created` 1, the new pair has a pending suggestion, no pending suggestion exists for a rejected pair, and every rejected row is unchanged
- Test file: `apps/api/src/capabilities/entity-resolution/merge-scan.test.ts`

### Requirement: ENT-34 Suggestions are listed with both contacts
`GET /merge-suggestions` SHALL return the workspace's suggestions with `score`, `reason`, `status` and the kept and dropped contacts, newest first by `(created_at, id)` keyset pages, filtered by `status` (`pending` by default, or `rejected`), and MUST answer 400 for a malformed `status`, `limit` or cursor.

#### Scenario: ENT-34 the list pages by cursor and rejects bad parameters
- **GIVEN** workspace A with three pending suggestions and one rejected
- **WHEN** a member reads `?limit=2`, then the `next` cursor, and then `?status=bogus`, `?limit=0` and `?cursor=x`
- **THEN** the pages hold 2 then 1 pending suggestions with `keep` the older contact, and the three bad requests answer 400
- Test file: `apps/api/src/capabilities/entity-resolution/merge-routes.test.ts`

### Requirement: ENT-35 Accepting merges into the older contact without losing links
`POST /merge-suggestions/:id/accept` SHALL, in one transaction, mark the suggestion accepted, move the removed contact's email identities and every row that links to it (deals, tasks, notes) onto the kept (older) contact, delete the removed one, and answer 200 with `keepId`. Nothing is copied from the removed contact, the removed contact's evidence rows are deleted with it, the kept contact's values and evidence MUST NOT change, and every contact foreign key MUST be moved or a suggestion link.

#### Scenario: ENT-35 accept keeps the older contact and moves identities and links
- **GIVEN** a pending suggestion for contacts K (older) and D, where D has an email identity `d@acme.com` and `email` `dd@acme.com` with no identity row, a deal, a task, a note and an evidence row for its `title` `Intern`, K has `title` `CEO` with an evidence row, and a second pending suggestion names D with a third contact
- **WHEN** a member accepts it
- **THEN** the answer is 200 with K's id, D no longer exists, the identity `d@acme.com` points at K, the deal, the task and the note link to K, K's `title` is still `CEO`, K's evidence row is unchanged, no `field_values` row names D, the accepted suggestion and the second suggestion are gone (the audit log has the `accepted` update), resolving `d@acme.com` or `dd@acme.com` returns K and creates no contact, and the audit log has a delete event for D
- Test file: `apps/api/src/capabilities/entity-resolution/merge-routes.test.ts`

#### Scenario: ENT-35 every contact foreign key is handled by the merge
- **GIVEN** all migrations have run
- **WHEN** the test reads every foreign key that references `contacts` from `pg_constraint`
- **THEN** each one is in records' `CONTACT_LINKS`, is `entity_identities.contact_id` or is `merge_suggestions.contact_a` or `contact_b`, and the test fails naming any other
- Test file: `apps/api/src/capabilities/entity-resolution/merge-migration.test.ts`

### Requirement: ENT-36 A decision applies once
Accept and reject SHALL apply only to a pending suggestion: a rejected one MUST answer 409 `already_decided`; an accepted one is deleted with the removed contact, so a repeated or losing accept, a non-uuid id and a missing or other-workspace id answer 404 `not_found`; of two concurrent decisions exactly one wins, and an accept MUST NOT deadlock with a concurrent resolve of the removed contact's address.

#### Scenario: ENT-36 repeated, concurrent and unknown decisions are refused and a concurrent resolve does not deadlock
- **GIVEN** a pending suggestion S and a rejected suggestion T
- **WHEN** two accepts of S and a resolve of S's removed contact's address run concurrently, then accept of T, then accept of `not-a-uuid` and of a random uuid
- **THEN** one accept answers 200 and the other 404 `not_found`, no row for S remains, the resolve succeeds without a deadlock error and the address then resolves to the kept contact, accepting T answers 409 `already_decided` and the last two answer 404, and only one contact was deleted
- Test file: `apps/api/src/capabilities/entity-resolution/merge-routes.test.ts`

### Requirement: ENT-37 Rejecting changes nothing but the suggestion
`POST /merge-suggestions/:id/reject` SHALL mark the suggestion rejected with `decided_at` set, answer 204, and MUST NOT change any contact or identity.

#### Scenario: ENT-37 reject keeps both contacts
- **GIVEN** a pending suggestion for two contacts
- **WHEN** a member rejects it
- **THEN** the answer is 204, the status is `rejected`, both contacts and their identities are unchanged, and the default list no longer shows it
- Test file: `apps/api/src/capabilities/entity-resolution/merge-routes.test.ts`

### Requirement: ENT-38 Suggestions are isolated per workspace and need the right role
Suggestions SHALL be visible and writable only within their workspace, with no workspace set a query MUST see nothing, a viewer MUST NOT scan, accept or reject, and a request without a session MUST answer 401.

#### Scenario: ENT-38 other workspaces, no workspace, viewers and anonymous callers are refused
- **GIVEN** a suggestion in workspace A, and sessions for a member of B, a viewer of A and no user
- **WHEN** B lists and accepts A's suggestion, the viewer scans and accepts, an anonymous caller lists, and `merge_suggestions` is read as `mycrm_app` with no workspace set
- **THEN** B's list is empty and its accept answers 404, the viewer's calls answer 403, the anonymous call answers 401, the unset read returns zero rows, and A's suggestion is still pending
- Test file: `apps/api/src/capabilities/entity-resolution/merge-isolation.test.ts`

### Requirement: ENT-39 A failing database leaves no half merge
A database failure during accept SHALL answer 503 with the transaction rolled back, so the suggestion stays pending and both contacts and their identities are unchanged.

#### Scenario: ENT-39 a failure mid-accept rolls everything back
- **GIVEN** a pending suggestion and a pool whose delete of the removed contact is made to fail
- **WHEN** a member accepts it
- **THEN** the answer is 503, the suggestion is still pending, both contacts exist, and the identity, the deal, the task and the note still point at the removed contact
- Test file: `apps/api/src/capabilities/entity-resolution/merge-routes.test.ts`
