## ADDED Requirements

### Requirement: IMP-79 An admin can read the HubSpot sync status
`GET /import/hubspot-sync` SHALL answer, for each of contacts, companies and deals in that order, `objectType`, `linked` (links not archived and not marked deleted, counted in SQL), `skipped`, `lastSyncedAt`, `lastError` and `updatedAt`, with zeros and nulls when no state row exists, and MUST NOT return ids, names or HubSpot property text.

#### Scenario: IMP-79 status with state, with none, and archived links
- **GIVEN** workspace A with 3 contact links (1 archived), 1 company link marked `record_deleted_at`, `skipped` 2 and `last_error` `hubspot_unavailable` on contacts, and workspace B with no rows
- **WHEN** an admin of A and an admin of B call the route
- **THEN** A gets `contacts` linked 2, skipped 2, lastError `hubspot_unavailable` and the row's `updatedAt`, `companies` linked 0 and `deals` zeros and nulls, B gets three zero entries, and the body has no other keys
- Test: `apps/api/src/capabilities/import/hubspot-sync-status.db.test.ts`

### Requirement: IMP-80 The status route is admin only, fails with 503 and is isolated
The route MUST answer 401 without a session, 403 for a member or viewer before any query, and 503 `unavailable` on a database failure; it SHALL read only the caller's workspace, and a context with no workspace set MUST see no rows.

#### Scenario: IMP-80 roles, failure and isolation
- **GIVEN** state and links in workspace A, a member, a viewer, an admin of B, no session and a failing pool
- **WHEN** each calls the route and a query runs as `mycrm_app` with no workspace set
- **THEN** the answers are 403, 403, three zero entries for B (nothing of A), 401 and 503 `unavailable`, and the no-workspace query sees 0 rows in both tables
- Test: `apps/api/src/capabilities/import/hubspot-sync-status.db.test.ts`

### Requirement: IMP-81 The HubSpot client turns every answer into a result
`createHubspotApi` SHALL call `GET /api/connections/hubspot`, `GET /api/import/hubspot-sync`, `PUT /api/connections/hubspot` and `DELETE /api/connections/hubspot?confirm=true` with the session cookie, return `{ kind: "ok", value }` for 200 and `{ kind: "error", code, message }` otherwise, MUST NOT throw on a network failure or a body of the wrong shape, and MUST NOT put response body text or the token into a message.

#### Scenario: IMP-81 ok, error statuses, network failure and malformed body
- **GIVEN** a fake fetch
- **WHEN** each call gets a valid body, 400 `hubspot_write_scope`, 403, 503, a rejected fetch and a 200 with `{}`
- **THEN** the first is `ok`, every other is an `error` with the server's code (or `network` or `malformed`) and a fixed message without the body text or the token, and nothing throws
- Test: `apps/web/src/hubspotApi.test.ts`

### Requirement: IMP-82 The page is for admins and reachable from the nav
`/settings/hubspot` SHALL render `HubspotPage` inside the shell, and `WorkspaceHeader` SHALL show a "HubSpot" link for admins only; a member or viewer who opens the path MUST see "HubSpot settings are for admins" and no request MUST be made.

#### Scenario: IMP-82 link and page by role
- **GIVEN** a viewer, a member and an admin
- **WHEN** the header and `Root` at `/settings/hubspot` are rendered for each
- **THEN** only the admin has the link and sees the page, the other two see the refusal text and the fake API got no call
- Test: `apps/web/src/HubspotPage.test.tsx`

### Requirement: IMP-83 An unconnected workspace shows a token form and connects
When the connection answer is `connected: false` or 404 `not_connected` the page SHALL show a password-type token field and "Connect HubSpot"; on success it SHALL show the connected view with hub id and scopes and an empty token field, and MUST NOT render the token anywhere.

#### Scenario: IMP-83 connect with a read-only token
- **GIVEN** a fake API answering not connected, then PUT 200 with hub `123` and scopes `crm.objects.contacts.read`
- **WHEN** the admin types ` pat-na1-abc ` and presses "Connect HubSpot"
- **THEN** PUT got `pat-na1-abc` trimmed once, the page shows hub `123` and the scope, the token text is nowhere in the document and the field is empty
- Test: `apps/web/src/HubspotPage.test.tsx`

### Requirement: IMP-84 A refused connect says why and clears the token
For each connect error the page SHALL show a specific message (`invalid_body`, `hubspot_invalid_token`, `hubspot_write_scope`, `hubspot_unavailable`, `unavailable`, 403, 401, network, unknown), MUST clear the token field, and MUST NOT show a connected view.

#### Scenario: IMP-84 write scope, rejected token and 503
- **GIVEN** a fake API answering 400 `hubspot_write_scope`, 400 `hubspot_invalid_token`, 503 `hubspot_unavailable` and a rejected fetch in turn
- **WHEN** the admin submits a token each time
- **THEN** each shows its own message (the write-scope one says a read-only token is needed), the field is empty after each, the token text is not in the document, and the page stays on the form
- Test: `apps/web/src/HubspotPage.test.tsx`

### Requirement: IMP-85 A connected workspace shows scopes, last sync and counts
The connected view SHALL show hub id, each verified scope, connected time, and per object type the last sync time ("never" when null), the count pulled and the skipped count; values SHALL be rendered as text.

#### Scenario: IMP-85 status view
- **GIVEN** a connection (hub `123`, two scopes, status `active`) and a sync status of contacts linked 12, skipped 1, synced at a fixed time, companies linked 0 never synced, deals linked 4
- **WHEN** the page loads
- **THEN** it shows hub `123`, both scopes, "Contacts: 12 pulled, 1 skipped", the sync time, "Companies: 0 pulled, never synced" and "Deals: 4 pulled", and no "Paused" notice
- Test: `apps/web/src/HubspotPage.test.tsx`

### Requirement: IMP-86 A paused sync shows its reason code
The page SHALL show "Paused" with the reason when the connection status is `error` or any object has `lastError` `owner_missing` with `updatedAt` not earlier than the connection's `connectedAt`, SHALL also show the token form labelled "Reconnect HubSpot" (calling the same connect) while paused, and SHALL show other `lastError` codes as "last attempt failed, will retry" without "Paused"; every code MUST have a fixed text and an unknown code a generic one.

#### Scenario: IMP-86 error status, owner_missing, a reconnect that clears it, a retryable error and an unknown code
- **GIVEN** five loads: status `error`; status `active` with `owner_missing` recorded after `connectedAt`; status `active` with `owner_missing` recorded before `connectedAt` (a reconnect happened); status `active` with `hubspot_unavailable`; status `active` with `weird_code`
- **WHEN** each is shown
- **THEN** the first two show "Paused", their reason code (`error` explains the token must be reconnected, `owner_missing` that an admin must reconnect) and a "Reconnect HubSpot" token form whose submit calls connect with the trimmed token, then reloads; the third shows no "Paused" and no reconnect form; the fourth shows the retry text and no "Paused"; the fifth a generic text; and none shows server text
- Test: `apps/web/src/HubspotPage.test.tsx`

### Requirement: IMP-87 Disconnect asks first and names what stops
"Disconnect" SHALL open a confirmation that names what happens (syncing stops, the token is deleted from mycrm, already imported records stay, the token stays active in HubSpot until deactivated there) and SHALL call the delete only on confirm, once; success shows the not-connected form and a notice to deactivate the token in HubSpot, failure shows the message and keeps the connected view.

#### Scenario: IMP-87 cancel, confirm, double click and failure
- **GIVEN** a connected workspace and a fake API for DELETE
- **WHEN** the admin opens the dialog and cancels, opens it and double-clicks confirm (200), and then, on a fresh page, confirms with DELETE answering 503
- **THEN** cancel makes no call, the confirm makes one call with `confirm=true` and shows the token form and the notice, and the 503 shows a message with the connected view still shown
- Test: `apps/web/src/HubspotPage.test.tsx`

### Requirement: IMP-88 Failed loads never show a state the page did not receive
If the connection read fails the page MUST show an error and no connected or form view; if only the sync status read fails it SHALL show the connection with "Sync status is unavailable" and no counts.

#### Scenario: IMP-88 connection 503, sync status 503 and a 401
- **GIVEN** fake APIs answering connection 503; connection ok with sync status 503; connection 401
- **WHEN** the page loads each
- **THEN** the first shows an error and neither the form nor the connected view, the second shows hub and scopes plus "Sync status is unavailable" and no counts, the third asks the person to sign in again
- Test: `apps/web/src/HubspotPage.test.tsx`
