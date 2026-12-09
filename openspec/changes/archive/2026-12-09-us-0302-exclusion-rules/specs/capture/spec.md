## Purpose

Capture holds incoming mail in a per-workspace queue until its checks pass, and lets a member set exclusion rules by domain, address and label so mail they do not want the CRM to read never reaches records.

## ADDED Requirements

### Requirement: CAP-10 The exclusion table is tenant data under forced RLS
The `capture_exclusions` table SHALL carry `workspace_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace. A row from another workspace MUST be invisible and unchangeable, and with no workspace set nothing MUST be visible.

#### Scenario: CAP-10 another workspace and no workspace see nothing
- **GIVEN** exclusion rules for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects all rows, deletes B's rule, inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its own rows, the delete changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: CAP-11 A rule is a domain, address or label, stored lowercased
A rule SHALL have kind `domain`, `address` or `label`, enforced by a check constraint, and `addExclusion` MUST store the value trimmed and lowercased.

#### Scenario: CAP-11 an invalid kind fails and the value is normalized
- **GIVEN** workspace A
- **WHEN** a row with kind `topic` is inserted, and `addExclusion` runs for kind `domain` and value `"  Example.COM  "`
- **THEN** the `topic` insert fails with a check violation, and the stored rule has kind `domain` and value `example.com`

### Requirement: CAP-12 One rule per kind and value
The database SHALL allow at most one rule per `(workspace_id, kind, value)`, enforced by a unique index, so two concurrent adds of the same rule end with one row.

#### Scenario: CAP-12 two concurrent adds of the same rule keep one row
- **GIVEN** no rule for kind `domain` and value `example.com` in workspace A
- **WHEN** two transactions insert that rule concurrently
- **THEN** exactly one commits and the other fails on the unique constraint, leaving one row

### Requirement: CAP-13 Members list the workspace's rules newest first
`GET /capture/exclusions` SHALL return the workspace's rules newest first. A viewer MAY read them, and rules from another workspace MUST NOT appear.

#### Scenario: CAP-13 a member lists only their workspace's rules
- **GIVEN** rules in workspaces A and B, and a member of A
- **WHEN** the member calls `GET /capture/exclusions`
- **THEN** the response is 200 with only A's rules, newest first, and no rule of B

### Requirement: CAP-14 Members add a rule
`POST /capture/exclusions` SHALL add a rule for the caller's workspace with the caller as actor and answer 201 with the rule. It MUST reject invalid input (an unknown kind, a value empty after trimming, longer than 254 characters, or not matching its kind) with 400 and a duplicate with 409, and a viewer MUST get 403.

#### Scenario: CAP-14 a member adds a rule and a viewer cannot
- **GIVEN** a member and a viewer of workspace A
- **WHEN** the member posts `{ kind: "domain", value: "Newsletters.Example.com" }` and the viewer posts `{ kind: "domain", value: "x.com" }`
- **THEN** the member gets 201 with a rule of kind `domain` and value `newsletters.example.com` and an id, that rule appears in a later list, and the viewer gets 403 with no row for `x.com`

#### Scenario: CAP-14 invalid and duplicate adds are rejected
- **GIVEN** a member of workspace A with an existing rule kind `domain` value `example.com`
- **WHEN** they post `{ kind: "topic", value: "x" }`, then `{ kind: "domain", value: "a@b.com" }`, then `{ kind: "address", value: "not-an-email" }`, then `{ kind: "label", value: "  " }`, then `{ kind: "label", value: <255 characters> }`, then `{ kind: "domain", value: "example.com" }` again
- **THEN** the first five answer 400 `{"error":"invalid_request"}` with no new row, and the duplicate answers 409 `{"error":"conflict"}` with still one row for that rule

### Requirement: CAP-15 Members remove a rule
`DELETE /capture/exclusions/:id` SHALL remove the workspace's rule and answer 204, and MUST answer 404 for a rule in another workspace or already removed. A viewer MUST get 403.

#### Scenario: CAP-15 a member removes an own rule, not another workspace's
- **GIVEN** a rule R in workspace A, a rule S in workspace B, and a member and viewer of A
- **WHEN** the member deletes R, then S's id, then R again, and the viewer deletes R
- **THEN** R's delete answers 204 and R is gone, S's delete answers 404 and S is unchanged, the repeat answers 404, and the viewer gets 403

### Requirement: CAP-16 Store failures fail closed
When the exclusion store fails, `GET`, `POST` and `DELETE /capture/exclusions` SHALL answer 503 `{"error":"unavailable"}` and MUST NOT add or remove a row.

#### Scenario: CAP-16 a store failure answers 503 and changes nothing
- **GIVEN** a member of workspace A and an exclusion store that throws
- **WHEN** the member calls `GET`, `POST` and `DELETE /capture/exclusions`
- **THEN** all three answer 503 with `{"error":"unavailable"}`, and no rule row was created or removed

### Requirement: CAP-17 The settings page lists and manages rules
The page at `/exclusions` SHALL list the workspace's rules and let members add and remove them. Viewers MUST see the rules read-only with a message that only members can change rules, and a failed action MUST show an error and keep the list.

#### Scenario: CAP-17 a member lists rules and adds and removes them on the page
- **GIVEN** a member on `/exclusions` with an API returning one rule and then a created rule
- **WHEN** the page loads, the member submits a new domain, and then clicks Remove on a rule
- **THEN** the rule is listed, the add call ran with the kind and value, the new rule appears, the Remove call ran with the rule's id, and the removed rule disappears

#### Scenario: CAP-17 a viewer sees rules read-only and a failure shows an error
- **GIVEN** a viewer on `/exclusions` with one rule, and separately a member whose add fails
- **WHEN** each renders
- **THEN** the viewer sees the rule, "Only members can manage exclusion rules." and no form, and the member sees an error with the list kept and no new rule added
