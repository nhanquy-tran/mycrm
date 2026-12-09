## ADDED Requirements

### Requirement: SAF-10 Every recipient must be an existing contact
`guardRecipients` SHALL accept a send only when every To, Cc and Bcc address, read from inside `<...>` (or the bare address), trimmed and lower-cased, equals the email of a contact in the caller's workspace. It SHALL return `VerifiedRecipients` and nothing else on success.

#### Scenario: SAF-10 contacts pass whatever the case or display name
- **GIVEN** a contact `ann@x.com`
- **WHEN** `guardRecipients` runs for `Ann Lee <ANN@x.com>` and for ` ann@x.com `
- **THEN** both return ok with the one address `ann@x.com` (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-11 One stranger refuses the whole send
`guardRecipients` MUST return `recipient_not_contact` for the whole send when any address is not a contact, and the error MUST NOT contain an address.

#### Scenario: SAF-11 a stranger among contacts refuses everything
- **GIVEN** a contact `ann@x.com` and no contact `eve@y.com`
- **WHEN** `guardRecipients` runs for `[ann@x.com, eve@y.com]`
- **THEN** it returns `recipient_not_contact`, no verified recipients, and the error text holds no address (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-12 Cc and Bcc are checked like To
`guardRecipients` SHALL apply the same rule to Cc and Bcc.

#### Scenario: SAF-12 a stranger in Cc or Bcc is refused
- **GIVEN** a contact `ann@x.com`
- **WHEN** `guardRecipients` runs with To `ann@x.com` and Cc `eve@y.com`, then with Bcc `eve@y.com`
- **THEN** both return `recipient_not_contact` (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-13 Malformed or smuggled addresses are invalid
`guardRecipients` SHALL return `invalid_request`, without a lookup, for an empty entry, a line break, a comma or semicolon, more than one `<` or `>`, an `@` in the display name, an address that is not `local@domain`, no recipient, or more than 5 distinct addresses in total.

#### Scenario: SAF-13 smuggling forms are refused before any lookup
- **GIVEN** a lookup that records its calls
- **WHEN** `guardRecipients` runs for `ann@x.com, eve@y.com`, `"eve@y.com" <ann@x.com>`, `ann@x.com` followed by a line break and `Bcc: eve@y.com`, an empty list and six addresses
- **THEN** each returns `invalid_request` and the lookup was never called (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-14 No way around the guard
`guardRecipients` and `proposeSendMail` MUST have no option, flag or actor that skips the check, and MUST treat `person`, `agent` and `system` actors alike.

#### Scenario: SAF-14 an override key or an agent actor changes nothing
- **GIVEN** a stranger `eve@y.com` and an actor of kind `agent`
- **WHEN** `proposeSendMail` runs with that actor, and again with an extra key `skipRecipientCheck: true`
- **THEN** the first returns `recipient_not_contact`, the second `invalid_request`, and nothing is stored (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-15 A refusal is audited without address text
A refusal with `recipient_not_contact` SHALL write one `audit_events` row (table `send_guard`, the caller's actor, the reason as changed column) in the caller's transaction, and no address or mail text MUST be stored or logged.

#### Scenario: SAF-15 a refused send leaves one audit row
- **GIVEN** a stranger `eve@y.com` and a person actor
- **WHEN** `proposeSendMail` is refused and its transaction commits
- **THEN** one `audit_events` row exists for table `send_guard` with that actor and reason `recipient_not_contact`, and no column of it holds `eve@y.com` (test: `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts`)

### Requirement: SAF-16 The guard fails closed
`guardRecipients` MUST return `unavailable` and nothing verified when the contact lookup throws, and MUST NOT return ok when the audit insert of a refusal throws.

#### Scenario: SAF-16 lookup and audit failures never allow a send
- **GIVEN** a lookup that throws, and a stranger with an audit insert that throws
- **WHEN** `guardRecipients` runs in each case
- **THEN** each returns `unavailable` and never ok (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-17 Proposal and approval use the guard
`proposeSendMail` and `sendMailHandler` SHALL decide recipients only through `guardRecipients`. `proposeSendMail` SHALL store in `outbound_mail.to_emails` only the normalised addresses the guard returned, and `sendMailHandler` SHALL pass those stored addresses to the guard, so a contact deleted before approval makes the approval stale with `recipient-unknown`.

#### Scenario: SAF-17 both entry points call the guard on one stored form
- **GIVEN** a contact `ann@x.com` and a spy on `guardRecipients`
- **WHEN** `proposeSendMail` runs with To `Ann Lee <ANN@x.com>`, then the contact is deleted and the sender approves
- **THEN** the stored `to_emails` equals `['ann@x.com']`, the guard ran in both steps and received `ann@x.com` at approval, the approval is rejected `recipient-unknown`, and the row stays `awaiting` (test: `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts`)

### Requirement: SAF-18 Contacts are per workspace
The guard MUST count only contacts of the caller's workspace, and with no workspace set every send is refused.

#### Scenario: SAF-18 another workspace's contact does not count
- **GIVEN** a contact `ann@x.com` in workspace B only
- **WHEN** the guard runs as workspace A and with no workspace set, using the real lookup and the app role
- **THEN** both return `recipient_not_contact` (test: `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts`)
