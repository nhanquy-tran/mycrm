## MODIFIED Requirements

### Requirement: IMP-65 Another workspace cannot see or change the connection
`hubspot_connections` MUST be readable and writable only inside its own workspace, and a context with no workspace SHALL see no rows. Deleting the workspace MUST delete the row (cascade); deleting the user who connected it MUST keep the row with `connected_by` set to null. `connected_by` and `connected_at` are updatable only through the connect PUT (IMP-89, IMP-90).

#### Scenario: IMP-65 isolation between workspaces
- **GIVEN** a connection in workspace A
- **WHEN** workspace B, and a session with no workspace set, select, update and delete as `mycrm_app`, and B inserts a row with A's workspace id
- **THEN** B and the empty context see 0 rows and change 0 rows, the insert fails with `42501`, and the app role cannot update `workspace_id`

## ADDED Requirements

### Requirement: IMP-89 Connecting hands the connection to the connecting admin
Every successful `PUT /connections/hubspot` (first connect or reconnect) SHALL set `connected_by` to the connecting admin and `connected_at` to the current time; the request body MUST NOT be able to set either. A first connect sets the same two columns, and the owner_missing clear that follows is then a no-op.

#### Scenario: IMP-89 reconnect takes over
- **GIVEN** a connection made by admin A, a connection whose `connected_by` is null because its admin was deleted, a workspace with no connection yet, and admin B
- **WHEN** B connects in each case with `{ "token": "pat-na1-new", "connectedBy": "<A>" }`
- **THEN** each answer is 200, `connected_by` is B and `connected_at` is the current time (later than before where a row existed), the token is the new one, and in the first-connect case the clear changes no rows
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
`connections` MUST clear the pause only by calling the required, injected `clearSyncPause` on the reconnect's own client.

#### Scenario: IMP-92 the clear is injected and shares the transaction
- **GIVEN** deps with a recording `clearSyncPause`
- **WHEN** an admin reconnects
- **THEN** the recorded call has the workspace id and the same client as the upsert
- Test: `apps/api/src/capabilities/connections/hubspot-takeover.test.ts`

### Requirement: IMP-93 A failed clear rolls the reconnect back
If clearing the pause fails, or a lock wait exceeds `SET LOCAL lock_timeout = '5s'` set inside the reconnect transaction, the reconnect MUST answer 503 `unavailable` and change nothing.

#### Scenario: IMP-93 clear failure keeps the old connection
- **GIVEN** a connection by admin A with token one, and a `clearSyncPause` that throws (or a state row locked by another transaction past the timeout)
- **WHEN** admin B reconnects with token two
- **THEN** in both cases the answer is 503 `unavailable`, `connected_by` is still A, the stored token still decrypts to token one, and the sync state is unchanged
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

A tick that read the old `connected_by` before the reconnect may write `owner_missing` just after it commits; the pause is derived from `connected_by`, not from `last_error`, so the next good page clears it.

#### Scenario: IMP-95 paused workspace resumes
- **GIVEN** a workspace paused with `owner_missing` because its connecting admin was deleted, and a stub HubSpot with one contact
- **WHEN** an admin reconnects and the tick runs
- **THEN** the tick fetches, writes the contact admitted as the new admin, and `last_error` stays null
- Test: `apps/api/src/capabilities/import/hubspot-takeover.db.test.ts`
