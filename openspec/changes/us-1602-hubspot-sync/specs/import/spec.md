## ADDED Requirements

### Requirement: IMP-67 Sync state and links are stored per workspace and tenant-isolated
The database SHALL have `hubspot_sync_state` (one row per workspace and object type) and `hubspot_links` (one row per workspace, object type and HubSpot id), both with RLS enabled and forced, policies on `workspace_id`, and `mycrm_app` update limited to the cursor, state and link columns.

#### Scenario: IMP-67 migration creates both tables with narrow grants
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_policies`, `has_column_privilege` and the unique constraints
- **THEN** both tables have forced RLS and policies, `workspace_id` and `hubspot_id` are not updatable, and a second link for the same workspace, type and HubSpot id is refused
- Test: `apps/api/src/capabilities/import/hubspot-sync.db.test.ts`

### Requirement: IMP-68 A tick pulls changed records within a page bound
The sync SHALL, for each object type of an `active` connection, fetch pages of 100 changed since the cursor, at most 5 pages per type per tick, upsert them through `upsertSyncedRecords`, link each to its HubSpot id and move the cursor to the last item of each written page.

#### Scenario: IMP-68 changed contacts are created and linked, bounded by pages
- **GIVEN** a stub HubSpot with 650 changed contacts, all modified within one minute, and no cursor
- **WHEN** one tick runs, then a second, then a third
- **THEN** the first creates 500 contacts linked to their HubSpot ids with the cursor at the 500th, the second resumes from the exact cursor and creates the remaining 150 without duplicates, and the third finds nothing new
- Test: `apps/api/src/capabilities/import/hubspot-sync.test.ts`

### Requirement: IMP-69 Sync never writes to HubSpot
The sync SHALL send only read requests to HubSpot: the object search and the archived list.

#### Scenario: IMP-69 every request is a read
- **GIVEN** a stub HubSpot recording each request during a full tick
- **WHEN** the tick ends
- **THEN** each request is a `POST` to a `/search` path or a `GET`, none is a `PATCH`, `PUT` or `DELETE`, and none targets a path outside `/crm/v3/objects/`
- Test: `apps/api/src/capabilities/import/hubspot-sync.test.ts`

### Requirement: IMP-70 A value a person edited is never overwritten
`upsertSyncedRecords` SHALL skip any field a person has edited on the record, read after locking the record, write the other changed fields, and never blank a value with an empty HubSpot property.

#### Scenario: IMP-70 a person-edited phone survives sync
- **GIVEN** a linked contact whose phone a person edited, and HubSpot now sends a different phone, a new title and an empty email
- **WHEN** the tick runs
- **THEN** the phone is unchanged, the title is updated, the email is unchanged, and no `person_edits` row was added
- Test: `apps/api/src/capabilities/import/hubspot-sync.test.ts`

### Requirement: IMP-71 Records archived in HubSpot are marked, not deleted
The sync SHALL set `archived_at` on the link of a record HubSpot reports as archived and keep the record; a later change of that HubSpot id SHALL clear the mark. A linked record a person deleted SHALL never be recreated: the link gets `record_deleted_at` and the item is skipped with a code.

#### Scenario: IMP-71 an archived contact is marked and kept
- **GIVEN** a linked contact and HubSpot listing its id as archived, and a second linked contact a person deleted in mycrm that HubSpot then changes
- **WHEN** the tick runs twice
- **THEN** the first link has `archived_at` set once (unchanged by the second tick), the contact still exists, and a later change to the same id clears the mark; the deleted contact is not recreated, its link has `record_deleted_at`, and `skipped` counts it
- Test: `apps/api/src/capabilities/import/hubspot-sync.db.test.ts`

### Requirement: IMP-72 A failed page keeps the cursor and a bad record never loops
A page whose fetch or write fails, including any database error, SHALL leave the cursor and that page's writes unchanged and set `last_error`; only a record failing deterministic validation (no name or email, a deal without a name, SQLSTATE class 22 or 23; an out-of-range amount counts as missing, not as a failure) SHALL be skipped with a code, counted in `skipped`, and passed by the cursor.

#### Scenario: IMP-72 a database failure rolls the page back and a bad record is skipped
- **GIVEN** a page of 3 contacts where the second has no first name, last name or email, and a deal named "A" with amount `-5`, and a second page whose write raises a database error (injected lock timeout) on one valid record
- **WHEN** the tick runs and then runs again with the failure removed
- **THEN** the first page commits two contacts and the deal (created with no amount) with `skipped` 1 and the cursor past it; the failed page left no rows, no skip count and no cursor move, with `last_error` set; the next tick writes all its valid records once
- Test: `apps/api/src/capabilities/import/hubspot-sync.db.test.ts`

### Requirement: IMP-73 HubSpot rate limits are backed off, then the tick stops
On 429 the sync SHALL wait the `Retry-After` seconds (at most 10, at most 3 tries per page), and if still limited SHALL stop that object type for the tick with the cursor kept and the connection `active`.

#### Scenario: IMP-73 429 then success, and persistent 429
- **GIVEN** a stub answering 429 with `Retry-After: 1` once then a page, and another stub answering 429 every time
- **WHEN** the tick runs against each with a fake sleep
- **THEN** the first writes the page after one wait, the second stops after 3 tries with no cursor move and the connection still `active`
- Test: `apps/api/src/capabilities/import/hubspot-sync.test.ts`

### Requirement: IMP-74 An invalid or revoked token pauses sync
On HubSpot 401 or 403 the sync SHALL set the connection status `error` through `setHubspotConnectionStatus` and stop; a workspace whose connection is not `active` SHALL not be synced, and one whose `connected_by` is null or no longer an admin SHALL pause with `last_error = 'owner_missing'`.

#### Scenario: IMP-74 401 pauses and the next tick skips the workspace
- **GIVEN** an active connection and a stub answering 401, and another workspace whose connecting admin was deleted
- **WHEN** the tick runs twice
- **THEN** the connection is `error` after the first, the second makes no HubSpot request for that workspace, the cursor is unchanged, the other workspace made no request and has `last_error = 'owner_missing'` on its sync state rows even though it never fetched, and the token appears in no log line or error
- Test: `apps/api/src/capabilities/import/hubspot-sync.test.ts`

### Requirement: IMP-75 Sync is tenant-isolated and fails closed without a tenant
Sync rows and synced records SHALL belong to the connection's workspace only; with no workspace set a read of the sync tables SHALL return nothing.

#### Scenario: IMP-75 another workspace sees and changes nothing
- **GIVEN** workspaces A and B, A synced
- **WHEN** B reads and updates `hubspot_links` and `hubspot_sync_state`, and a connection with no `app.workspace_id` reads them
- **THEN** B sees and changes no row, and the unset connection sees no row
- Test: `apps/api/src/capabilities/import/hubspot-sync.db.test.ts`

### Requirement: IMP-76 The cursor advances over equal timestamps and replays are idempotent
The sync SHALL order and filter by the object's modified property and `hs_object_id`, and writes SHALL use the unique link key and a per-workspace, per-type lock on the state row so a replayed page or a concurrent tick creates no second record.

#### Scenario: IMP-76 a page of equal timestamps advances and a replay is idempotent
- **GIVEN** 150 contacts with the same modified time, and a tick interrupted after page one
- **WHEN** ticks run until nothing is left, page one is replayed, and then two ticks run concurrently on 100 new contacts
- **THEN** exactly 250 contacts and links exist with no unlinked record, the cursor holds the last id, and the replay changed no row
- Test: `apps/api/src/capabilities/import/hubspot-sync.db.test.ts`

### Requirement: IMP-77 Missing HubSpot properties are handled
The sync SHALL treat absent, null or empty properties as missing, create a contact from an email alone, link an existing contact or company by exact email or name only when exactly one record matches and none other of that type is linked to it, and never hold or fail on a missing field.

#### Scenario: IMP-77 sparse and matching records
- **GIVEN** a HubSpot contact with only an email, a contact whose email matches an existing mycrm contact, a company with a null domain, and two HubSpot companies named alike with one matching mycrm company
- **WHEN** the tick runs
- **THEN** the first is created with the email as first name, the second is linked to the existing contact without a duplicate, the null-domain company is created with no domain, and the first alike-named company links the match while the second gets its own record
- Test: `apps/api/src/capabilities/import/hubspot-sync.test.ts`

### Requirement: IMP-78 One failing workspace does not stop the others
`runHubspotSyncTick` SHALL find active workspaces through `list_hubspot_sync_workspaces()` (owned by `connections`, active connections only, no ciphertext) and sync each independently; each page SHALL be admitted as the connecting admin, `record_create` for new records and `internal_write` for updates.

#### Scenario: IMP-78 a failing workspace does not stop the others
- **GIVEN** as `mycrm_app` with no workspace set, two workspaces with active connections (the list function returns exactly those two ids and no `error` one), the first failing with a 503 from HubSpot and the second healthy
- **WHEN** the tick runs
- **THEN** the second syncs, the first has `last_error = 'hubspot_unavailable'` and an unchanged cursor, and neither failure stopped the healthy one
- Test: `apps/api/src/capabilities/import/hubspot-sync.db.test.ts`
