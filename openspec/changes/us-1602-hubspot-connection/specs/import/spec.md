## Purpose

Import and coexistence let a new customer bring data from other tools and run mycrm beside them. This capability starts with a read-only HubSpot connection.

## ADDED Requirements

### Requirement: IMP-57 An admin connects HubSpot with a verified read-only token
An admin SHALL connect HubSpot by sending a private app token; the API MUST verify it with HubSpot's token-info endpoint through the injectable client and store the hub id and scopes.

#### Scenario: IMP-57 a read-only token connects
- **GIVEN** an admin and a stub HubSpot answering hub `123` with scopes `crm.objects.contacts.read` and `crm.objects.deals.read`
- **WHEN** they `PUT /connections/hubspot` with `{ "token": "pat-na1-abc" }`
- **THEN** the answer is 200 with `connected: true`, hub `123` and the scopes, the stub received the token once, and one `hubspot_connections` row exists

### Requirement: IMP-58 The token is stored encrypted and never shown
The token MUST be stored only as AES-256-GCM ciphertext bound to the workspace, and no response, log, error or audit row SHALL contain it.

#### Scenario: IMP-58 only ciphertext is stored and nothing echoes the token
- **GIVEN** a successful connect with token `pat-na1-abc`
- **WHEN** the row, the PUT and GET responses, captured console output and `audit_events` are inspected
- **THEN** `token_ciphertext` starts with `v1.`, decrypts to the token only with this workspace's associated data, and the token appears nowhere else

### Requirement: IMP-59 A token with any write scope is refused
A token carrying a scope ending `.write` or equal to `crm.import` MUST be refused with 400 `hubspot_write_scope`, and nothing SHALL be stored.

#### Scenario: IMP-59 a write scope stores nothing
- **GIVEN** a stub answering scopes `crm.objects.contacts.read` and `crm.objects.contacts.write`, and another answering only `oauth`
- **WHEN** an admin connects with each
- **THEN** the first answers 400 `hubspot_write_scope`, the second 400 `hubspot_invalid_token` (no read scope), and no row exists

### Requirement: IMP-60 Bad input and rejected tokens answer 400
A missing, non-string, empty, over-long or whitespace-containing token MUST answer 400 `invalid_body` before HubSpot is called; a token HubSpot rejects with 401 or 403 MUST answer 400 `hubspot_invalid_token`.

#### Scenario: IMP-60 invalid input and a rejected token
- **GIVEN** an admin
- **WHEN** they send `{}`, `{ "token": 5 }`, `{ "token": "a b" }`, and a valid-looking token the stub rejects with 401
- **THEN** the first three answer 400 `invalid_body` with no stub call, the last answers 400 `hubspot_invalid_token`, and no row exists

### Requirement: IMP-61 HubSpot and database failures fail closed
HubSpot 5xx, timeout, network error or an unreadable answer MUST answer 503 `hubspot_unavailable`; a database or cipher failure MUST answer 503 `unavailable`; nothing SHALL be stored and a previously stored token stays.

#### Scenario: IMP-61 failures answer 503 and keep the old token
- **GIVEN** a connected workspace and a stub that answers 500, then times out, then returns garbage; and separately a failing store
- **WHEN** the admin reconnects with a new token each time
- **THEN** the answers are 503 `hubspot_unavailable` (three times) and 503 `unavailable`, and the stored ciphertext still decrypts to the first token

### Requirement: IMP-62 Only an admin connects or disconnects; a member can see status
`PUT` and `DELETE` SHALL answer 403 for a member or viewer and 401 without a session; `GET` MUST answer for any member and never include the token or ciphertext.

#### Scenario: IMP-62 roles gate the routes
- **GIVEN** a member, a viewer, an admin and no session
- **WHEN** each calls PUT, DELETE and GET
- **THEN** PUT and DELETE are 403 for member and viewer and 401 without a session; GET is 200 for a member with hub id, scopes and status and no token field

### Requirement: IMP-63 Reconnecting replaces the token
A second connect in the same workspace SHALL replace the stored token, hub id and scopes and set status `active`; two concurrent connects MUST end with one row.

#### Scenario: IMP-63 reconnect and a concurrent double connect
- **GIVEN** a connected workspace
- **WHEN** an admin connects with token B, and then two connects run at once
- **THEN** the single row decrypts to one of the tokens written last and the row count is 1

### Requirement: IMP-64 Disconnect confirms, deletes the token and stops sync
`DELETE /connections/hubspot` without `confirm=true` MUST answer 400 `confirmation_required`; with it the row SHALL be deleted and the answer says `revokedAtProvider: false`; an unconnected workspace answers 404 `not_connected`, and `readHubspotToken` MUST then throw.

#### Scenario: IMP-64 disconnect deletes and readHubspotToken fails closed
- **GIVEN** a connected workspace
- **WHEN** an admin calls DELETE without confirm, then with `confirm=true`, then again
- **THEN** the answers are 400, 200 (row gone, `revokedAtProvider` false) and 404, and `readHubspotToken` throws; a row that cannot be decrypted is marked `error` and `readHubspotToken` throws

### Requirement: IMP-65 Another workspace cannot see or change the connection
`hubspot_connections` MUST be readable and writable only inside its own workspace, and a context with no workspace SHALL see no rows. Deleting the workspace MUST delete the row (cascade); deleting the user who connected it MUST keep the row with `connected_by` set to null.

#### Scenario: IMP-65 isolation between workspaces
- **GIVEN** a connection in workspace A
- **WHEN** workspace B, and a session with no workspace set, select, update and delete as `mycrm_app`, and B inserts a row with A's workspace id
- **THEN** B and the empty context see 0 rows and change 0 rows, the insert fails with `42501`, and the app role cannot update `workspace_id` or `connected_by`

### Requirement: IMP-66 All HubSpot calls go through one injectable client
The code SHALL call HubSpot only through `HubspotClient` built on `ConnectionDeps.hubspot.fetch`, and the only request on connect MUST be the token-info POST with a 5 second timeout.

#### Scenario: IMP-66 the stub sees exactly one token-info request
- **GIVEN** a stub `fetch` recording requests
- **WHEN** an admin connects and then reads status
- **THEN** the stub saw one POST to `https://api.hubapi.com/oauth/v2/private-apps/get/access-token-info` with body `{ "tokenKey": ... }` and the GET made no HubSpot call
