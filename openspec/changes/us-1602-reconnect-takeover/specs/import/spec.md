## ADDED Requirements

### Requirement: IMP-89 Reconnecting hands the connection to the reconnecting admin
A successful `PUT /connections/hubspot` on an existing connection SHALL set `connected_by` to the reconnecting admin and `connected_at` to the current time; the request body MUST NOT be able to set either.

#### Scenario: IMP-89 reconnect takes over
- **GIVEN** a connection made by admin A, and admin B
- **WHEN** B reconnects with `{ "token": "pat-na1-new", "connectedBy": "<A>" }`
- **THEN** the answer is 200, `connected_by` is B, `connected_at` is later than before, and the token is the new one
- Test: `apps/api/src/capabilities/connections/hubspot-takeover.test.ts`

### Requirement: IMP-90 The column grant is widened, and only that far
`mycrm_app` MUST be able to update `connected_by` and `connected_at` on `hubspot_connections` and MUST still be unable to update `workspace_id`.

#### Scenario: IMP-90 grants after the migration
- **GIVEN** the migrated database
- **WHEN** `mycrm_app` updates `connected_by`, `connected_at` and then `workspace_id` on its own row
- **THEN** the first two succeed and the third fails with `42501`
- Test: `apps/api/src/capabilities/import/hubspot-takeover.db.test.ts`

### Requirement: IMP-91 Reconnecting clears owner_missing through the sync capability
A successful reconnect MUST set `last_error` to null on this workspace's `hubspot_sync_state` rows where it is `owner_missing`, through `clearOwnerMissing`; other values and other workspaces SHALL be untouched.

#### Scenario: IMP-91 only owner_missing in this workspace is cleared
- **GIVEN** workspace A with state rows `owner_missing`, `owner_missing` and `hubspot_unavailable`, and workspace B with `owner_missing`
- **WHEN** an admin of A reconnects
- **THEN** A's two `owner_missing` rows have `last_error` null, A's third row and B's row are unchanged, and a second reconnect also succeeds
- Test: `apps/api/src/capabilities/import/hubspot-takeover.db.test.ts`

### Requirement: IMP-92 connections never writes the sync tables
`connections` MUST clear the pause only by calling the injected `clearSyncPause` on the reconnect's own client; without it the reconnect SHALL still succeed.

#### Scenario: IMP-92 the clear is injected and shares the transaction
- **GIVEN** deps with a recording `clearSyncPause`, and deps without one
- **WHEN** an admin reconnects with each
- **THEN** the recorded call has the workspace id and the same client as the upsert, and the deps without it answer 200
- Test: `apps/api/src/capabilities/connections/hubspot-takeover.test.ts`

### Requirement: IMP-93 A failed clear rolls the reconnect back
If clearing the pause fails, the reconnect MUST answer 503 `unavailable` and change nothing.

#### Scenario: IMP-93 clear failure keeps the old connection
- **GIVEN** a connection by admin A with token one, and a `clearSyncPause` that throws
- **WHEN** admin B reconnects with token two
- **THEN** the answer is 503 `unavailable`, `connected_by` is still A, the stored token still decrypts to token one, and the sync state is unchanged
- Test: `apps/api/src/capabilities/connections/hubspot-takeover.test.ts`

### Requirement: IMP-94 Every write of last_error sets updated_at
An update that changes `last_error` on `hubspot_sync_state` SHALL set `updated_at` to the current time, whichever code writes it.

#### Scenario: IMP-94 setting and clearing both move updated_at
- **GIVEN** a state row with an old `updated_at`
- **WHEN** `last_error` is set to `db_failed`, and later cleared, by updates that do not mention `updated_at`
- **THEN** `updated_at` is newer after each update, and an update that leaves `last_error` unchanged leaves `updated_at` as written
- Test: `apps/api/src/capabilities/import/hubspot-takeover.db.test.ts`

### Requirement: IMP-95 After a takeover the next tick syncs
A workspace paused with `owner_missing` whose connection is taken over by an admin SHALL be synced by the next tick as that admin.

#### Scenario: IMP-95 paused workspace resumes
- **GIVEN** a workspace paused with `owner_missing` because its connecting admin was deleted, and a stub HubSpot with one contact
- **WHEN** an admin reconnects and the tick runs
- **THEN** the tick fetches, writes the contact admitted as the new admin, and `last_error` stays null
- Test: `apps/api/src/capabilities/import/hubspot-takeover.db.test.ts`
