## ADDED Requirements

### Requirement: ONB-50 The connections page lists the member's mailboxes
The page at `/settings/connections` SHALL list the signed-in member's connections from `GET /api/connections` with account email, status and connected time, and no token field. With no connections it MUST show an empty state with the Connect button. When the list cannot be loaded it MUST show an error with a retry and no list.

#### Scenario: ONB-50 lists connections and shows an empty state
- **GIVEN** a member with one connection, and another member with none
- **WHEN** each opens `/settings/connections`
- **THEN** the first sees the account email, status and connected time, and the second sees the empty state with a Connect Google button (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-50 a failed list shows an error and retry
- **GIVEN** `GET /api/connections` answers 503 once and then 200
- **WHEN** the page loads and the member presses Retry
- **THEN** the error is shown with no list at first, and after Retry the list appears (test file `apps/web/src/ConnectionsPage.test.tsx`)

### Requirement: ONB-51 Connect starts Google and the return result is shown
The Connect Google button SHALL navigate to `/api/connections/google/start`. On return the page SHALL show a success banner for `?connected=google` and a message for each of `cancelled`, `invalid_request`, `missing_scope`, `provider_error` and `unavailable`; any other `error` value MUST show a generic message and never the raw value.

#### Scenario: ONB-51 connect navigates to the start route
- **GIVEN** the page with no connections
- **WHEN** the member presses Connect Google
- **THEN** `navigate` is called with `/api/connections/google/start` (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-51 the return result is a banner
- **GIVEN** the page opened with `?connected=google`, with `?error=missing_scope`, with `?error=cancelled`, and with an unknown `?error` value containing markup
- **WHEN** it renders
- **THEN** the first shows a connected message, the second a message that both read-only permissions are needed, the third a message that the connection was cancelled at Google and nothing was connected, and the fourth the generic message without the raw value (test file `apps/web/src/ConnectionsPage.test.tsx`)

### Requirement: ONB-52 Disconnect shows what will be purged before anything is deleted
Pressing Disconnect SHALL open a dialog that loads `GET /api/connections/google/impact` and names the account email and the counts of calendar events, held mail and sync cursors that will be deleted; when `shared` is true it MUST say that no synced data is deleted because another member uses the mailbox. No DELETE SHALL be sent before the member confirms, and when the impact cannot be loaded the dialog MUST offer no confirm.

#### Scenario: ONB-52 the dialog names the counts and sends nothing until confirmed
- **GIVEN** an impact of 12 calendar events, 3 held mail and 1 sync cursor for `owner@example.com`
- **WHEN** the member presses Disconnect, and then Cancel
- **THEN** the dialog named the email and the three counts, no DELETE was sent, and the dialog is closed (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-52 a shared mailbox says nothing is deleted
- **GIVEN** an impact with `shared` true and zero counts
- **WHEN** the member presses Disconnect
- **THEN** the dialog says no synced data will be deleted because another member uses this mailbox (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-52 an impact failure offers no confirm
- **GIVEN** `GET /api/connections/google/impact` answers 503
- **WHEN** the member presses Disconnect
- **THEN** the dialog shows an error and has no Confirm button, and no DELETE was sent (test file `apps/web/src/ConnectionsPage.test.tsx`)

### Requirement: ONB-53 Confirming disconnects once and shows the result or the error
Confirm SHALL send one `DELETE /api/connections/google?confirm=true` and be disabled while it is in flight. On 200 the row SHALL disappear and a line SHALL show the purged counts, adding that Google access could not be revoked automatically when `revoked` is false. On 404 the list MUST reload. On 503, 400 `confirmation_required` or any other failure the dialog SHALL stay open with an error and a retry, and the row MUST remain. A 401 SHALL navigate to `/sign-in`.

#### Scenario: ONB-53 success removes the row and shows the result
- **GIVEN** a connection, an impact, and a DELETE answering 200 with `revoked` false and 12 calendar events purged
- **WHEN** the member presses Disconnect and clicks Confirm twice quickly
- **THEN** exactly one DELETE with `confirm=true` was sent, the row is gone, and the result line shows the counts and the revoke note (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-53 a 503 keeps the connection and allows a retry
- **GIVEN** a DELETE answering 503 and then 200
- **WHEN** the member confirms, then presses Retry
- **THEN** after the first answer the dialog shows the unavailable error and the row remains, and after the retry the row is gone (test file `apps/web/src/ConnectionsPage.test.tsx`)

### Requirement: ONB-54 The connections client maps every answer
`createConnectionsApi` SHALL map list, impact and disconnect answers to ok, unauthenticated (401), not_connected (404) or error with a user-readable message (400 `confirmation_required`, 503 and others); a network error or malformed body MUST map to error.

#### Scenario: ONB-54 status mapping
- **GIVEN** a stub fetch answering 200, 400 `confirmation_required`, 401, 404, 503 and a malformed 200 body in turn, and one that rejects
- **WHEN** the client calls list, impact and disconnect
- **THEN** each answer maps as stated, disconnect always sends `confirm=true` with `credentials: "same-origin"`, and the rejected fetch maps to error (test file `apps/web/src/api.test.ts`)

### Requirement: ONB-55 The page is reachable
`Root` SHALL serve `/settings/connections` inside the signed-in shell for every role, and `WorkspaceHeader` SHALL link to it.

#### Scenario: ONB-55 route and header link
- **GIVEN** signed-in users with roles viewer and admin
- **WHEN** each opens `/settings/connections`
- **THEN** both see the Connections page and the header has a "Connections" link to `/settings/connections` (test files `apps/web/src/Root.test.tsx`, `apps/web/src/WorkspaceHeader.test.tsx`)
