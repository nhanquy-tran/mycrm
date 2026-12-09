## Purpose
Memory keeps what the CRM knows over time. This change adds the company playbook: who we sell to, how we sell and our stages, as append-only versions.

## ADDED Requirements

### Requirement: MEM-40 The playbook has three sections and every edit is a new version
The workspace playbook SHALL have the sections `audience`, `approach` and `stages`. Saving a section SHALL append a version one higher than the current one (the first is 1) and MUST NOT change or delete an earlier version. The body SHALL be trimmed and be 1 to 2000 characters. `mycrm_app` MUST hold no update or delete privilege on `playbook_versions`.

#### Scenario: MEM-40 saving twice keeps both versions
- **GIVEN** an admin of workspace A and an empty playbook
- **WHEN** the admin saves `audience` with ` Dentists ` and then with `Dentists and vets`
- **THEN** `playbook_versions` has versions 1 (`Dentists`) and 2 (`Dentists and vets`) for A, `readPlaybook` returns version 2, and an `update` or `delete` on the table as `mycrm_app` fails with SQLSTATE `42501` (test file `apps/api/src/capabilities/memory/playbook.db.test.ts`)

### Requirement: MEM-41 Saving checks the version the editor saw
`PUT /playbook/:section` SHALL take `expectedVersion` (0 when the section has none) and answer 409 `version_conflict` without writing when it differs from the current version. Concurrent saves with the same `expectedVersion` SHALL end with exactly one success, enforced by a transaction lock plus the unique index. Saving a body equal to the current one SHALL write nothing and answer 200 with the current version.

#### Scenario: MEM-41 a stale save is refused and two concurrent saves leave one version
- **GIVEN** `approach` at version 1 and two admins who both loaded version 1
- **WHEN** both save concurrently with `expectedVersion` 1, and then one saves again with `expectedVersion` 1
- **THEN** one answers 200 with version 2, the other and the later save answer 409 `version_conflict` with no body text in the response, and the table has versions 1 and 2 only (test file `apps/api/src/capabilities/memory/playbook.db.test.ts`)

#### Scenario: MEM-41 saving the same text again writes nothing
- **GIVEN** `approach` at version 1 with body `Demo first`
- **WHEN** an admin saves `Demo first` with `expectedVersion` 1
- **THEN** the response is 200 with version 1 and the table still has one row (test file `apps/api/src/capabilities/memory/playbook.db.test.ts`)

### Requirement: MEM-42 Invalid input is refused before any query
Before any query, the API SHALL answer 404 for a section other than the three, and 400 `invalid_playbook` for a malformed body, a missing, null, blank or non-string `body`, a body over 2000 characters, or an `expectedVersion` that is not an integer of 0 or more.

#### Scenario: MEM-42 bad section and bad bodies
- **GIVEN** an admin and a pool that records every query
- **WHEN** the admin puts to `/playbook/pricing`, and to `/playbook/audience` a malformed body, `{"body":null,"expectedVersion":0}`, `{"body":"  ","expectedVersion":0}`, a 2001-character body, and `{"body":"x","expectedVersion":"1"}`
- **THEN** the first answers 404, the rest answer 400 `invalid_playbook`, and the pool ran no query (test file `apps/api/src/capabilities/memory/playbook.test.ts`)

### Requirement: MEM-43 Roles gate the playbook routes
`GET /playbook` SHALL answer 200 for any signed-in member including a viewer and 401 without a session. `PUT /playbook/:section` SHALL answer 403 for a member or viewer and 401 without a session, before the handler runs. The workspace SHALL come from the session only.

#### Scenario: MEM-43 admin, member, viewer and anonymous callers
- **GIVEN** an admin, a member, a viewer and a caller without a session for workspace A
- **WHEN** each calls GET and PUT
- **THEN** GET answers 200 for the first three and 401 for the anonymous caller, PUT answers 200 for the admin, 403 for the member and viewer and 401 for the anonymous caller, and only the admin's PUT wrote a row (test file `apps/api/src/capabilities/memory/playbook.test.ts`)

### Requirement: MEM-44 The playbook is isolated per workspace and writes are audited
Rows in `playbook_versions` SHALL be visible and insertable only for the context workspace under row-level security, as `mycrm_app`. Each write SHALL record an audit event with actor kind `person` and the admin's id and no body text.

#### Scenario: MEM-44 other workspaces and no context see nothing, writes are audited
- **GIVEN** versions in workspace A and B, connected as `mycrm_app`
- **WHEN** acting in A it selects all rows and inserts a row for B, then with no workspace set it selects all rows, and an admin of A saves `audience`
- **THEN** A sees only its rows, the insert fails with SQLSTATE `42501`, the unset selection returns 0 rows, and the save has an audit event with actor kind `person`, the admin's id, and no body text in its data (test file `packages/db/src/isolation.db.test.ts`)

### Requirement: MEM-45 The interview apply seeds the stages entry
A successful first `POST /onboarding/pipeline-interview/apply` SHALL, in the same transaction, insert `stages` version 1 with source `seed` and the saved names in order, one per line. It MUST NOT replace an existing `stages` entry, and a refused apply (409 `stages_exist`, 400) MUST seed nothing. If the seed fails the apply SHALL answer 503 `unavailable` and roll back the stages too.

#### Scenario: MEM-45 apply seeds version 1 and a failed seed rolls back
- **GIVEN** an admin of workspace A with no stages, and separately a pool whose playbook insert fails
- **WHEN** the admin applies `[" Lead ", "Quote", "Won"]`, and then applies in the failing case
- **THEN** the first returns 201 and `stages` version 1 has body `Lead\nQuote\nWon` with source `seed`; the second returns 503 `unavailable` with no stage row and no playbook row (test file `apps/api/src/capabilities/onboarding/interview.db.test.ts`)

#### Scenario: MEM-45 a refused apply seeds nothing
- **GIVEN** workspace A with a stage `New` and no playbook
- **WHEN** an admin applies `["Lead", "Won"]`
- **THEN** the response is 409 `stages_exist` and `playbook_versions` has no row for A (test file `apps/api/src/capabilities/onboarding/interview.db.test.ts`)

### Requirement: MEM-46 AI tasks read the playbook through one function, failing closed
`readPlaybook(client)` SHALL return, inside the caller's workspace transaction, the current entry of each section (`null` when never written) and nothing from another workspace. A database error SHALL be thrown as `playbook_unavailable` and MUST NOT return defaults.

#### Scenario: MEM-46 reads current entries and fails closed
- **GIVEN** workspace A with `audience` at version 2 and no `approach`, workspace B with `approach`, and separately a client whose query throws
- **WHEN** `readPlaybook` runs in A and in the failing client
- **THEN** A's result has `audience` version 2, `approach` `null`, `stages` `null`, and the failing call throws `playbook_unavailable` (test file `apps/api/src/capabilities/memory/playbook.db.test.ts`)

### Requirement: MEM-47 The running API serves the playbook routes
`createApp` SHALL mount `playbookRoutes` when given the `memory` deps and `main.ts` SHALL pass them. A database failure on either route SHALL answer 503 `unavailable` and write nothing.

#### Scenario: MEM-47 routes answer through createApp and a database error is 503
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `memory` deps that `main.ts` passes, an admin, and a pool whose queries throw
- **WHEN** the admin calls `GET /playbook` on a working pool, then GET and PUT on the failing pool, and GET on an app built without the `memory` deps
- **THEN** the first answers 200, the failing calls answer 503 `unavailable`, and the app without the deps answers 404 (test file `apps/api/src/capabilities/memory/playbook.test.ts`)

### Requirement: MEM-48 An admin edits the playbook on a settings page
The web app SHALL serve `PlaybookPage` at `/settings/playbook`, reached from a "Playbook" header link shown to admins only. For an admin the page SHALL show one textarea per section filled with the current text, send `PUT` with the loaded version on "Save" for that section, and show "Saved" with the new version. A member or viewer SHALL see the text read-only and no Save button.

#### Scenario: MEM-48 an admin edits and saves, a member reads only
- **GIVEN** `Root` at `/settings/playbook` with a signed-in admin, a fake playbook client returning `audience` version 1 and a successful save, and a second render for a member
- **WHEN** the admin sees the "Playbook" header link, edits `audience` and clicks its "Save"
- **THEN** save was called once with that text and `expectedVersion` 1, the page shows "Saved", and the member's render shows the text, no header link and no Save button (test file `apps/web/src/PlaybookPage.test.tsx`)

### Requirement: MEM-49 The playbook page shows failures and keeps the typed text
A load failure SHALL show an alert and no form. A 409 SHALL say the playbook changed and to reload, a 400 SHALL show the 2000-character limit, and a 503 or network failure SHALL say nothing was saved. The typed text SHALL stay after every failure.

#### Scenario: MEM-49 save failures show alerts and keep the text
- **GIVEN** `PlaybookPage` for an admin with a fake client whose save answers 409, then 400, then 503, and a second render whose load fails
- **WHEN** the admin edits `approach` and clicks "Save" three times
- **THEN** the page shows the changed alert, then the limit alert, then the nothing-saved alert with the typed text in the field each time, and the second render shows an alert and no form (test file `apps/web/src/PlaybookPage.test.tsx`)
