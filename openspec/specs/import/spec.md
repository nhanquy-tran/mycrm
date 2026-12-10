# import Specification

## Purpose
Import brings a person's existing spreadsheet or export into mycrm. This capability starts with the pure reading layer: a safe CSV reader and a mapping from columns to contact, company and deal fields, with Pipedrive and HubSpot export templates. Writing, dry run and undo come in later changes.

## Requirements

### Requirement: IMP-01 The reader follows RFC 4180
`parseCsv` SHALL read quoted fields, doubled quotes inside them, embedded line breaks (LF or CRLF) inside quotes, CRLF or LF record ends, a final record without a line break, and a leading UTF-8 byte order mark, and MUST skip blank lines between records.

#### Scenario: IMP-01 quotes, embedded newlines, BOM and CRLF are read exactly
- **GIVEN** the bytes of `﻿name,note\r\n"Ann ""A"" Lee","line1\nline2"\r\n\r\nBob,plain` (no final line break)
- **WHEN** `parseCsv` reads them
- **THEN** it returns `ok` with header `["name","note"]` and rows `[["Ann \"A\" Lee","line1\nline2"],["Bob","plain"]]`, with no BOM in the first header cell
- Test: `apps/api/src/capabilities/import/csv.test.ts`

### Requirement: IMP-02 The delimiter is a comma or a semicolon
`parseCsv` SHALL use `;` when the header line, outside quotes, has more semicolons than commas, otherwise `,`, and MUST return the delimiter it used.

#### Scenario: IMP-02 a semicolon file and a comma file with a semicolon in quotes
- **GIVEN** `a;b;c\n1;2;3` and `a,b\n"x;y;z",2`
- **WHEN** `parseCsv` reads each
- **THEN** the first returns delimiter `;` and row `["1","2","3"]`, the second returns delimiter `,` and row `["x;y;z","2"]`
- Test: `apps/api/src/capabilities/import/csv.test.ts`

### Requirement: IMP-03 Size and row limits are enforced
`parseCsv` MUST refuse input over 10 MiB (10,485,760 bytes) with `too_large` and more than 20,000 data rows with `too_many_rows`, before returning any rows, and MUST accept input exactly at either limit.

#### Scenario: IMP-03 at the limits it reads, one over it refuses
- **GIVEN** a file of exactly 20,000 data rows, one of 20,001, one of exactly 10,485,760 bytes and one of 10,485,761 bytes
- **WHEN** `parseCsv` reads each
- **THEN** the first and third return `ok`, the second returns `{ ok: false, code: "too_many_rows" }`, the fourth `{ ok: false, code: "too_large" }`, and none throws
- Test: `apps/api/src/capabilities/import/csv.test.ts`

### Requirement: IMP-04 Unreadable input answers a code and never throws
`parseCsv` MUST return `{ ok: false, code }` for empty input or a header with no data row (`empty`), a quote left open at the end or a quote inside an unquoted field (`malformed_csv`), and bytes that are not valid UTF-8 (`invalid_encoding`), and MUST return no partial rows.

#### Scenario: IMP-04 each unreadable input has its code
- **GIVEN** `""`, `"a,b\n"`, `a,b\n"open,1`, `a,b\nx"y,1` and the bytes `61 2c 62 0a ff fe`
- **WHEN** `parseCsv` reads each
- **THEN** the codes are `empty`, `empty`, `malformed_csv`, `malformed_csv` and `invalid_encoding`, and none carries rows or throws
- Test: `apps/api/src/capabilities/import/csv.test.ts`

### Requirement: IMP-05 The Pipedrive template maps the documented export columns
`pipedriveTemplate` SHALL map the documented Pipedrive person, organization and deal export columns to fields of one object each, matching header cells case-insensitively after trimming.

#### Scenario: IMP-05 a Pipedrive people, organization and deals header
- **GIVEN** the headers `Person - Name`, `Person - Email - Work`, `Person - Phone - Work`, `Person - Organization`; `Organization - Name`; and `Deal - Title`, `Deal - Value`, `Deal - Stage`, `Deal - Organization`
- **WHEN** `buildMapping` is called with the Pipedrive template for each header
- **THEN** the people header maps to contacts `name`, `email`, `phone`, `company_name`, the organization header to companies `name`, and the deals header to deals `name`, `amount`, `stage_name`, `company_name`
- Test: `apps/api/src/capabilities/import/templates.test.ts`

### Requirement: IMP-06 The HubSpot template maps the documented export columns
`hubspotTemplate` SHALL map the documented HubSpot contact, company and deal export columns to fields of one object each, matching header cells case-insensitively after trimming.

#### Scenario: IMP-06 a HubSpot contacts, companies and deals header
- **GIVEN** the headers `First Name`, `Last Name`, `Email`, `Phone Number`, `Job Title`, `Company Name`; `Name`, `Company Domain Name`; and `Deal Name`, `Amount`, `Deal Stage`, `Associated Company`
- **WHEN** `buildMapping` is called with the HubSpot template for each header
- **THEN** the contacts header maps to `first_name`, `last_name`, `email`, `phone`, `title`, `company_name`, the companies header to `name`, `domain`, and the deals header to `name`, `amount`, `stage_name`, `company_name`
- Test: `apps/api/src/capabilities/import/templates.test.ts`

### Requirement: IMP-07 A template is detected only when the match is clear
`detectTemplate` SHALL return the template whose columns match the most header cells when at least two match and no other template matches as many; otherwise it MUST return `null`.

#### Scenario: IMP-07 best match, too few matches and a tie
- **GIVEN** the headers `Deal - Title,Deal - Value,Deal - Stage`, `Email,Foo`, and a header whose cells match two columns each of two different templates
- **WHEN** `detectTemplate` reads each
- **THEN** the first returns the Pipedrive deals template, the second `null` (one match), and the third `null` (tie)
- Test: `apps/api/src/capabilities/import/templates.test.ts`

### Requirement: IMP-08 Unknown columns are listed and never guessed
`buildMapping` SHALL list every header cell that neither the template nor an override maps in `unknownColumns` (by index), MUST NOT map it by fuzzy name, and SHALL let an override map a column to a standard field or to `custom.<key>` for a key matching `^[a-z][a-z0-9_]{0,39}$`.

#### Scenario: IMP-08 an unmapped column is listed, an override adds a custom field
- **GIVEN** the header `First Name,Email,Favourite Colour,Referral Code` and the HubSpot template, with an override of column 2 to `custom.favourite_colour`
- **WHEN** `buildMapping` is called
- **THEN** columns 0 and 1 map to `first_name` and `email`, column 2 maps to `custom.favourite_colour`, `unknownColumns` is `[3]`, and no field is mapped from the name `Referral Code`
- Test: `apps/api/src/capabilities/import/mapping.test.ts`

### Requirement: IMP-09 An invalid mapping is refused
`buildMapping` MUST return `{ ok: false, code }` for two columns mapped to the same target (`duplicate_target`), an override of a column index outside the header (`unknown_column`), a target that is not a field of the object or a bad custom key (`invalid_target`), and no mapped column for a required field of the object (`missing_required_mapping`), and MUST NOT throw.

#### Scenario: IMP-09 each invalid mapping has its code
- **GIVEN** a contacts header `A,B,C`
- **WHEN** `buildMapping` gets overrides of A and B both to `email`; of column 7 to `email`; of C to `amount` (a deals field); of C to `custom.Bad Key`; and overrides that map no first-name or name column
- **THEN** the codes are `duplicate_target`, `unknown_column`, `invalid_target`, `invalid_target` and `missing_required_mapping`
- Test: `apps/api/src/capabilities/import/mapping.test.ts`

### Requirement: IMP-10 Rows become mapped records with trimmed values
`mapRows` SHALL turn each row into a `MappedRow` of the mapping's object with its row number (the first data row is 1), standard fields and custom values as trimmed strings, MUST drop empty or whitespace-only cells, and SHALL split a contacts `name` at the first space into first and last name when no `first_name` column is mapped.

#### Scenario: IMP-10 values are trimmed, blanks dropped and a name split
- **GIVEN** a contacts mapping of `name`, `email`, `custom.plan` and rows `["  Ann Lee ","ann@x.com"," pro "]` and `["Bob","  ",""]`
- **WHEN** `mapRows` runs
- **THEN** row 1 has first name `Ann`, last name `Lee`, email `ann@x.com` and custom `plan` = `pro`, and row 2 has first name `Bob` and no `email` or `plan` key
- Test: `apps/api/src/capabilities/import/rows.test.ts`

### Requirement: IMP-11 Row errors are collected per row with a code
`mapRows` MUST collect a `RowError` with row number, column index (when one applies) and a code instead of throwing: `column_count` when a row's cell count differs from the header's, `missing_required` when a required field is blank, and `invalid_value` for a deal amount that is negative or not a number matching `^-?\d{1,12}([.,]\d{1,2})?$` after removing spaces and a leading `$` or `€`; good rows MUST still be returned, and a bad row MUST NOT also appear as a record.

#### Scenario: IMP-11 bad rows are reported, good rows survive
- **GIVEN** a deals mapping of `name`, `amount` and rows `["Big","1200.50"]`, `["Short"]`, `["","50"]`, `["Neg","-5"]`, `["Text","12abc"]`, `["Euro","€ 99,5"]`
- **WHEN** `mapRows` runs
- **THEN** records are rows 1 (amount `1200.50`) and 6 (amount `99.50`), and errors are `{row:2,code:"column_count"}`, `{row:3,column:0,code:"missing_required"}`, `{row:4,column:1,code:"invalid_value"}`, `{row:5,column:1,code:"invalid_value"}`
- Test: `apps/api/src/capabilities/import/rows.test.ts`

### Requirement: IMP-12 Errors never carry cell text
A `RowError` SHALL hold only the row number, column index and code, and the capability MUST NOT write cell or header text to logs, so that contact data cannot leak through error output.

#### Scenario: IMP-12 an error for a secret-looking cell holds no cell text
- **GIVEN** a deals mapping and the row `["", "secret-token-123"]` plus a non-numeric amount `secret-amount-456`
- **WHEN** `mapRows` runs and the test serialises every returned error with `JSON.stringify` while spying on `console`
- **THEN** the serialised errors contain neither `secret-token-123` nor `secret-amount-456`, only keys `row`, `column` and `code`, and the console spies were not called
- Test: `apps/api/src/capabilities/import/rows.test.ts`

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
`hubspot_connections` MUST be readable and writable only inside its own workspace, and a context with no workspace SHALL see no rows. Deleting the workspace MUST delete the row (cascade); deleting the user who connected it MUST keep the row with `connected_by` set to null. `connected_by` and `connected_at` are updatable only through the connect PUT (IMP-89, IMP-90).

#### Scenario: IMP-65 isolation between workspaces
- **GIVEN** a connection in workspace A
- **WHEN** workspace B, and a session with no workspace set, select, update and delete as `mycrm_app`, and B inserts a row with A's workspace id
- **THEN** B and the empty context see 0 rows and change 0 rows, the insert fails with `42501`, and the app role cannot update `workspace_id`

### Requirement: IMP-66 All HubSpot calls go through one injectable client
The code SHALL call HubSpot only through `HubspotClient` built on `ConnectionDeps.hubspot.fetch`, and the only request on connect MUST be the token-info POST with a 5 second timeout.

#### Scenario: IMP-66 the stub sees exactly one token-info request
- **GIVEN** a stub `fetch` recording requests
- **WHEN** an admin connects and then reads status
- **THEN** the stub saw one POST to `https://api.hubapi.com/oauth/v2/private-apps/get/access-token-info` with body `{ "tokenKey": ... }` and the GET made no HubSpot call

### Requirement: IMP-13 Batch and row tables are tenant data with forced RLS
The database SHALL have tables `import_batches` and `import_rows`, each with a `workspace_id` tenant column, row-level security enabled and forced, select, insert and delete policies and grants for `mycrm_app` (no update), an `-- owner: import` comment, the ADR-0010 audit trigger, `unique (batch_id, row_number)`, and a composite foreign key `(batch_id, workspace_id)` on delete cascade. Both tables cascade from `workspaces(id)`; batches also cascade from `created_by` (`users(id)`).

#### Scenario: IMP-13 migration creates both tables with forced RLS, grants, audit trigger and keys
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class`, `has_table_privilege('mycrm_app', ...)`, the audit coverage check, the owner comments and the constraints
- **THEN** RLS is enabled and forced on both, `mycrm_app` has select, insert and delete and no update, both have their audit trigger and owner comment, deleting a batch deletes its rows, and deleting a workspace or the creating user deletes its batches and rows
- Test: `apps/api/src/capabilities/import/migration.test.ts`

### Requirement: IMP-14 A dry run stores a previewed batch and writes no records
`POST /import/dry-run` SHALL read the CSV, map it and store one batch with status `previewed`, `expires_at` 24 hours after `created_at`, the mapping, the counts of rows, creates, updates and errors, and one `import_rows` row per data row, and MUST NOT insert, update or delete any contact, company, deal, field value or evidence row.

#### Scenario: IMP-14 a three-row contacts file is previewed and records are unchanged
- **GIVEN** workspace A with one contact `ana@acme.com`, and a member's session
- **WHEN** the member posts a contacts CSV with rows for `ana@acme.com`, `new@acme.com` and a row with no first name, using the HubSpot template
- **THEN** the answer is 201 with status `previewed`, counts `{ rows: 3, create: 1, update: 1, error: 1 }` and `expires_at` 24 hours after creation; `import_batches` has one row and `import_rows` three with `created_by` the member; and the contacts, companies, deals, field values and evidence rows are exactly as before
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`

### Requirement: IMP-15 Rows are matched to existing records by email, domain, or name and company
`matchExisting` SHALL be read-only and return the oldest existing record that matches, comparing lower-cased and trimmed values: a contact by `email`, a company by `domain`, a deal by `name` together with its company (found by company name); a row without its key, or whose company name finds no company, SHALL be a `create`, and a match SHALL be an `update` carrying `matched_record_id`.

#### Scenario: IMP-15 contacts, companies and deals match on their keys
- **GIVEN** a contact `Ana@Acme.com`, a company `Acme` with domain `acme.com`, and deals "Renewal" at Acme, "Renewal" with no company and "Pilot" at Acme
- **WHEN** dry runs are made for contacts ` ana@acme.com ` and `bob@acme.com` and a row with no email, companies `ACME.com`, `zed.io` and a row with no domain, and deals ("Renewal", "acme"), ("Renewal", no company), ("Renewal", "Unknown Co") and ("Pilot", "Acme")
- **THEN** the first contact, the `acme.com` company and the deals ("Renewal", "acme"), ("Renewal", no company) and ("Pilot", "Acme") are `update` with the matching ids, every other row is `create`, and no record row changed
- Test: `apps/api/src/capabilities/import/match.db.test.ts`

### Requirement: IMP-16 Bad rows and in-file duplicates are errors without cell text
A row that the row mapping reports, and a row whose match key repeats an earlier row of the same file, SHALL be stored with action `error` and a code (`duplicate_in_file` for the repeat) and no `data`, MUST NOT stop the other rows, and the code MUST NOT contain or log any cell text.

#### Scenario: IMP-16 a missing name and a repeated email become errors and the rest is kept
- **GIVEN** a contacts CSV with rows `Ana,ana@acme.com`, `Ann,ANA@acme.com`, `,x@acme.com` and `Bob,bob@acme.com`
- **WHEN** the dry run is stored
- **THEN** rows 1 and 4 are `create`, row 2 is `error` `duplicate_in_file`, row 3 is `error` `missing_required`, the error rows have null `data`, and no log line or error body contains `ana@acme.com`
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`

### Requirement: IMP-17 The preview shows counts and the first 50 rows of each action
The dry run answer and `GET /import/batches/:id` SHALL return `{ id, object, status, expires_at, counts, preview }` with `preview.create`, `preview.update` and `preview.error` each holding at most the first 50 rows by `row_number`, with counts taken from the whole batch, and `cache-control: no-store`.

#### Scenario: IMP-17 sixty creates show fifty rows and a count of sixty, and GET returns the same
- **GIVEN** a CSV of 60 new contacts, 2 matching contacts and 3 invalid rows
- **WHEN** the member posts it and then reads the batch with `GET /import/batches/:id`
- **THEN** both answers have counts `{ rows: 65, create: 60, update: 2, error: 3 }`, `preview.create` has the rows 1 to 50 in order, `preview.update` has 2 items with `record_id`, `preview.error` has 3 items with only `row` and `code`, and the header `cache-control` is `no-store`
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`

### Requirement: IMP-18 Members and admins may dry-run, and the write is admitted
The routes SHALL answer 401 without a session and 403 `forbidden` to a viewer, SHALL allow a member or an admin, and the dry run SHALL call the admission function for the person with action class `internal_write` before storing, answering 403 `not_admitted` and storing nothing when it does not run. For a person `admit` runs every class their role allows except `external_send` (autonomy levels govern AI and agent actions), so this refusal is a fail-closed guard that no person's request reaches today, and the scenario does not exercise it.

#### Scenario: IMP-18 no session, viewer, member and admin
- **GIVEN** workspace A with a viewer, a member and an admin
- **WHEN** a request is made with no session, then as the viewer, then as the member and as the admin
- **THEN** the answers are 401, 403 `forbidden` with no batch stored, 201 and 201
- Test: `apps/api/src/capabilities/import/routes.test.ts`

### Requirement: IMP-19 Bad requests are refused with a specific status and store nothing
The dry run SHALL answer 400 `invalid_request` for a body that is not JSON, an `object`, `template` or `overrides` value that is not allowed, or a `csv` that is not a string; 400 `invalid_mapping` when the mapping is refused; 400 with the reader's code for `empty`, `too_many_rows`, `malformed_csv` and `invalid_encoding`; and 413 `too_large` over the size limit; `GET` SHALL answer 404 `not_found` for a non-uuid id before any query; none of these SHALL answer 503 or store a batch.

#### Scenario: IMP-19 each bad request gets its status and leaves no batch
- **GIVEN** workspace A and a member's session
- **WHEN** the member posts `not json`, `{ "object": "orders", "csv": "a" }`, `{ "object": "contacts", "csv": 5 }`, an override to a target that does not exist, a CSV with an open quote, a header-only CSV, a CSV with 20,001 rows and a CSV over 10 MiB, then reads `GET /import/batches/not-a-uuid`
- **THEN** the statuses are 400 `invalid_request`, 400 `invalid_request`, 400 `invalid_request`, 400 `invalid_mapping`, 400 `malformed_csv`, 400 `empty`, 400 `too_many_rows`, 413 `too_large` and 404 `not_found`, and `import_batches` has no row
- Test: `apps/api/src/capabilities/import/routes.test.ts`

### Requirement: IMP-20 A batch is gone after 24 hours
`GET /import/batches/:id` SHALL answer 404 `expired` for a batch whose `expires_at` has passed, whether or not the purge has run.

#### Scenario: IMP-20 an expired batch is not readable before the purge
- **GIVEN** a stored batch whose `expires_at` is one minute in the past and a second whose `expires_at` is one minute ahead
- **WHEN** the member reads each
- **THEN** the first answers 404 `expired` and its rows still exist, and the second answers 200
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`

### Requirement: IMP-21 Expired batches are purged by the worker
`import_purge_expired()` SHALL be `security definer` with an empty search path, executable by `mycrm_app` and not by `public`, and SHALL raise 42501 when its owner cannot bypass RLS. `purgeExpiredBatches` SHALL delete every batch of every workspace whose `expires_at` has passed together with its rows, MUST keep unexpired batches, MUST be safe to run twice, and the worker SHALL run it on every tick; when the delete fails the data stays hidden and the job reports only its name and error.

#### Scenario: IMP-21 purge removes expired batches in all workspaces and keeps live ones
- **GIVEN** an expired batch in workspace A, an expired batch in workspace B and a live batch in A, each with rows
- **WHEN** `purgeExpiredBatches` runs twice, and once more on a pool whose delete fails
- **THEN** after the first run only the live batch and its rows remain, the second run deletes nothing and succeeds, and the failing run throws without deleting the live batch; `public` cannot execute `import_purge_expired()` and a call with a non-bypass owner raises 42501
- Test: `apps/api/src/capabilities/import/purge.db.test.ts`

### Requirement: IMP-22 Batches are isolated per workspace
A batch and its rows SHALL be readable and deletable only in their own workspace, a read of another workspace's batch id MUST answer 404 `not_found`, and with no workspace set a query MUST see nothing.

#### Scenario: IMP-22 another workspace and an unset workspace see nothing
- **GIVEN** a batch in workspace A with rows
- **WHEN** a member of workspace B calls `GET /import/batches/:id` with A's id, and `import_batches` and `import_rows` are read as `mycrm_app` in B and with no workspace set
- **THEN** the route answers 404 `not_found` and both reads return zero rows
- Test: `apps/api/src/capabilities/import/routes.test.ts`

### Requirement: IMP-23 A failure stores nothing and answers 503
Parse, match and insert SHALL run in one transaction, and a database failure at any step MUST roll back, leave no batch and no rows, and answer 503 `unavailable` without cell text in the body or the log.

#### Scenario: IMP-23 a failing row insert leaves no batch
- **GIVEN** a pool whose `import_rows` insert is made to fail
- **WHEN** a member posts a valid three-row CSV
- **THEN** the answer is 503 `unavailable`, `import_batches` and `import_rows` have no row for the workspace, and the body and the log contain no cell text
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`

### Requirement: IMP-25 Batches and rows carry the apply state and stay tenant-isolated
The database SHALL allow batch status `applying`, `committed` and `partial` besides `previewed` and `undone`, give `import_batches` an `applied_at` column and `import_rows` the columns `applied_at`, `result_record_id`, `previous_values`, `written_fields` and `apply_error`, and grant `mycrm_app` update only on the status, `applied_at` and `expires_at` of batches and only on those apply columns of rows, with an update policy on `workspace_id` and RLS still forced.

#### Scenario: IMP-25 migration adds the columns, the statuses and the narrow update grants
- **GIVEN** all migrations have run
- **WHEN** the test reads the columns, the status check, `has_column_privilege('mycrm_app', ...)` and `pg_policies`
- **THEN** the new columns and statuses exist, `mycrm_app` may update only the named columns, `workspace_id` and `created_by` are not updatable, the apply body cannot name `expires_at`, both tables have an update policy, and RLS is enabled and forced
- Test: `apps/api/src/capabilities/import/apply-migration.test.ts`

### Requirement: IMP-26 Applying a previewed batch creates and updates the previewed rows
`POST /import/batches/:id/apply` SHALL, for a `previewed` batch, create a record for each `create` row and update the matched record of each `update` row from the stored mapped values, skip `error` rows, write in chunks of 500 rows with one transaction per chunk, end the batch `committed` and answer 200 with `{ id, status, counts: { applied, skipped, failed } }`.

#### Scenario: IMP-26 a previewed contacts batch is applied
- **GIVEN** a previewed contacts batch with one `create` row, one `update` row for an existing contact with an empty phone, and one `error` row
- **WHEN** a member posts to apply
- **THEN** the answer is 200 with status `committed` and counts `{ applied: 2, skipped: 0, failed: 0 }`, the new contact exists, the existing contact has the new phone, the error row created nothing, and the rows are marked applied
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-27 An imported value never overwrites a person's edit
An update from an import SHALL lock the matched record and read the person-edited fields after the lock in the same transaction, then skip every field a person has edited on that record, skip a value equal to the current one, write each other field, and MUST NOT write `field_values` or `person_edits` rows; the winner of a field a person edited MUST stay that person's value.

#### Scenario: IMP-27 an edited title is kept and an unedited phone is imported
- **GIVEN** a contact whose title and `firstName` a person edited and whose phone nobody edited, and an `update` row with a different title, first name and phone
- **WHEN** the batch is applied
- **THEN** a person edit made between the preview and the apply is also kept, the title and first name are unchanged, the phone is the imported one, `written_fields` lists only the phone, the batch counts the row as applied, and no `field_values` or `person_edits` row was added
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-28 Each applied row keeps what undo needs
Each applied row SHALL store its `applied_at`, the `result_record_id` of the record created or updated, the previous value of every field written (null for a field that was empty, null for a created record) and the fields written with the batch id as source of kind `import`.

#### Scenario: IMP-28 created ids and previous values are stored per row
- **GIVEN** a batch with one `create` row and one `update` row that changes a phone from `111` to `222`
- **WHEN** it is applied
- **THEN** the create row's `result_record_id` is the new contact's id with null `previous_values`, the update row's `previous_values` holds the phone `111`, its `written_fields` holds `222`, and both name this batch
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-29 A failure mid-way leaves a partial batch with the applied rows listed
When a chunk fails, `applyBatch` SHALL roll back only that chunk, keep the chunks already written and marked applied, end the batch `partial` and answer 200 with `failed` counting the rows not applied; each row SHALL be written under a savepoint so a row error does not fail the rest of its chunk, the rows of a chunk that rolled back SHALL get `apply_error` `write_failed`, and a row that cannot apply SHALL get an `apply_error` code and never cell text.

#### Scenario: IMP-29 a failing second chunk leaves the first chunk applied
- **GIVEN** a batch of 1,000 `create` rows and a pool whose write fails for the second chunk
- **WHEN** a member applies it
- **THEN** the batch is `partial`, rows 1 to 500 are applied with their record ids, rows 501 to 1,000 have no `applied_at`, `apply_error` `write_failed` and no record was created for them, and the counts are `{ applied: 500, skipped: 0, failed: 500 }`
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-30 One audit event is written per batch
`applyBatch` SHALL write exactly one audit event with table `import_apply` and the batch id as row id, in the transaction that sets the final status, and no cell text SHALL appear in it.

#### Scenario: IMP-30 one import_apply event for a batch of three rows
- **GIVEN** a previewed batch of three `create` rows
- **WHEN** it is applied
- **THEN** `audit_events` has exactly one row with table `import_apply` and that batch id as `row_id`, operation `update`, with actor kind `person`, and it holds no cell value
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-31 A batch applies at most once
The claim SHALL update the status from `previewed` to `applying` in one guarded statement that also sets `applied_at` and `expires_at` to 30 days ahead, so the purge never deletes an `applying` batch; so that of two concurrent applies one wins and the other answers 409 `not_applicable`; an expired batch answers 404 `expired`; a batch in any other status answers 409 `not_applicable` and writes nothing.

#### Scenario: IMP-31 two concurrent applies create each record once
- **GIVEN** a previewed batch of ten `create` rows
- **WHEN** two applies run at the same time, then a third runs after both, and a separate batch set to `applying` is given to `purgeExpiredBatches`
- **THEN** one answers 200 and the other 409 `not_applicable`, so does the third, ten contacts exist, an expired batch answers 404 `expired`, and the purge leaves the `applying` batch with `expires_at` about 30 days ahead
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-32 Applying is for members and admins, and the write is admitted
The route SHALL answer 401 without a session and 403 `forbidden` to a viewer, SHALL allow a member or an admin, and SHALL call the admission function for the person with action class `internal_write` before claiming, answering 403 `not_admitted` and leaving the batch `previewed` when it does not run.

#### Scenario: IMP-32 no session, viewer, member and admin
- **GIVEN** workspace A with a viewer, a member and an admin, and two previewed batches
- **WHEN** an apply is made with no session, as the viewer, then as the member and as the admin
- **THEN** the answers are 401, 403 `forbidden` with the batch still `previewed`, 200 and 200
- Test: `apps/api/src/capabilities/import/apply-routes.test.ts`

### Requirement: IMP-33 Bad ids and store failures answer a specific status
The route SHALL answer 404 `not_found` for a non-uuid id before any query and for another workspace's batch, and 503 `unavailable` for a database failure before the claim, in which case the batch MUST stay `previewed`; a validation problem MUST NOT answer 503.

#### Scenario: IMP-33 non-uuid, foreign batch and failing store
- **GIVEN** a batch in workspace A, a member of workspace B and a member of A with a pool whose claim fails
- **WHEN** B applies A's batch id, A's member applies `not-a-uuid`, then A's member applies the batch on the failing pool
- **THEN** the answers are 404 `not_found`, 404 `not_found` with no query run, and 503 `unavailable`, and the batch is still `previewed`
- Test: `apps/api/src/capabilities/import/apply-routes.test.ts`

### Requirement: IMP-34 Company and stage names are resolved and rows that cannot apply are marked
`applyImportRows` SHALL find the company of `company_name` by lower-cased name or create it once, find the stage of `stage_name` by name or use the first stage, skip `custom.*` and `contact_name`, and mark an `update` row whose matched record no longer exists `record_missing` and a contact email now held by another contact `email_taken`, committing the other rows of the chunk and ending the batch `partial`.

#### Scenario: IMP-34 deals get their company and stage, a deleted match is marked
- **GIVEN** a deals batch with two `create` rows naming company `Acme` (not yet existing) and stage `Won` or an unknown stage, and an `update` row whose deal was deleted after the preview
- **WHEN** the batch is applied
- **THEN** one company `Acme` exists, the first deal has the `Won` stage, the second the first stage, the update row has `apply_error` `record_missing`, and the batch is `partial`
- **AND** in a contacts batch of three `create` rows where the second row's email was taken by another contact after the preview, the second row has `apply_error` `email_taken`, the other two are applied in the same chunk, and the batch is `partial`
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-35 Applying is isolated per workspace
An apply, its written records and its row updates SHALL touch only the caller's workspace, and with no workspace set an update of `import_batches` or `import_rows` MUST change nothing.

#### Scenario: IMP-35 another workspace's rows cannot be updated
- **GIVEN** an applied batch in workspace A and a pool connected as `mycrm_app`
- **WHEN** an update of its rows and batch is run in workspace B and with no workspace set
- **THEN** both statements change zero rows, and workspace B has no new records
- Test: `apps/api/src/capabilities/import/apply-migration.test.ts`

### Requirement: IMP-36 An applied batch is kept 30 days and an unapplied one 24 hours
The claim SHALL set `expires_at` to 30 days after the apply, so `purgeExpiredBatches` keeps the batch until then, and a batch never applied MUST still expire after 24 hours.

#### Scenario: IMP-36 the purge keeps an applied batch and deletes a stale preview
- **GIVEN** a batch applied one day ago and a previewed batch whose `expires_at` is one minute in the past, each with rows
- **WHEN** `purgeExpiredBatches` runs
- **THEN** the applied batch and its rows remain with `expires_at` about 29 days ahead, and the stale preview and its rows are deleted
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-37 Batches and rows carry the undo state and stay tenant-isolated
The database SHALL give `import_batches` an `undone_at` column and `import_rows` an `undo_outcome` column limited to `deleted`, `restored`, `kept` and `record_missing`, and grant `mycrm_app` update on them in addition to the apply grants, with RLS still forced; an update with another workspace or no workspace set MUST change nothing.

#### Scenario: IMP-37 migration adds the undo columns with narrow grants
- **GIVEN** all migrations have run
- **WHEN** the test reads the columns, the check, `has_column_privilege('mycrm_app', ...)` and runs an update of an undone batch in workspace B and with no workspace
- **THEN** the columns and check exist, `workspace_id` and `created_by` are not updatable, both updates change zero rows, and RLS is enabled and forced
- Test: `apps/api/src/capabilities/import/undo-migration.test.ts`

### Requirement: IMP-38 Undo removes untouched created records and restores changed values
`POST /import/batches/:id/undo` SHALL, for a `committed` or `partial` batch within 7 days of its apply, delete each record the batch created that nobody edited or linked, put back the previous value of each field the batch changed, end the batch `undone`, set each row's `undo_outcome`, clear `previous_values` and `written_fields`, and answer 200 with the counts and the lists of what was undone and what was kept.

#### Scenario: IMP-38 an applied batch is undone
- **GIVEN** an applied contacts batch with one created contact and one update row that changed a phone from `111` to `222`
- **WHEN** an admin posts to undo
- **THEN** the answer is 200 with status `undone`, counts `{ deleted: 1, restored: 1, kept: 0, missing: 0 }`, the created contact is gone, the phone is `111`, the rows have outcomes `deleted` and `restored`, their `previous_values` and `written_fields` are null, and no `field_values` or `person_edits` row was added
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-39 Created records that were edited or linked stay and are listed
A record created by the batch SHALL be kept, with reason `edited` or `linked`, when after locking it a person has edited any field, or a note, task or deal references it, or field evidence, a memory fact, a custom value, a stage check or a linked transcript exists for it; a record already deleted SHALL be reported `record_missing`.

#### Scenario: IMP-39 edited and linked contacts stay
- **GIVEN** an applied batch of created contacts: one edited by a person, one with a note, one with a deal, one with a memory fact, one with a custom value, one with a stage check on its deal, one with a linked transcript, one untouched, and one already deleted
- **WHEN** an admin undoes the batch
- **THEN** only the untouched contact is deleted, the edited, noted, dealt, memory-fact, stage-check and transcript-linked ones stay and are listed with reasons `edited` and `linked`, the deleted one is `record_missing`, the memory fact, custom value, stage check and transcript still exist, and the counts are `{ deleted: 1, restored: 0, kept: 7, missing: 1 }`
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-40 Changed values come back unless changed since
For an `update` row, each field of `written_fields` SHALL be restored to its previous value (null if it was empty) unless a person edited it or its current value differs from the value the batch wrote; the row SHALL be `restored` when every field went back and otherwise `kept` with the kept field names; a person's edit MUST always win.

#### Scenario: IMP-40 a field changed since the apply is kept
- **GIVEN** an applied update row that wrote phone `222` and title `CEO` over `111` and empty, and afterwards a person edited the title
- **WHEN** an admin undoes the batch
- **THEN** the phone is `111`, the title is still the person's value, the row is `kept` with reason `edited` and fields `["title"]`, and no cell text is in the answer
- **AND** when the phone had been changed to `333` by another write, the phone stays `333` with reason `changed`
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-41 A company created by the batch is removed only when unused
A company listed in `created_company` SHALL be deleted only after the batch's records are processed and only if no contact, deal, note or task references it, no field evidence, memory fact or custom value exists for it, and nobody edited it; otherwise it SHALL stay and be listed.

#### Scenario: IMP-41 an unused company goes, a shared one stays
- **GIVEN** an applied deals batch that created companies `Acme`, `Beta`, `Gamma` and `Delta`, where after the apply a person's contact was linked to `Beta` and a memory fact was stored for `Gamma` and a custom value for `Delta`
- **WHEN** an admin undoes the batch
- **THEN** `Acme` is deleted, `Beta`, `Gamma` and `Delta` stay with the memory fact and custom value intact and are listed with reason `linked`
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-42 A batch is undone at most once
The claim SHALL update the status to `undone` in one guarded statement in the transaction of the work, so that of two concurrent undos one answers 200 and the other 409 `already_undone`, and a later undo answers 409 `already_undone` and changes nothing.

#### Scenario: IMP-42 two concurrent undos and a third
- **GIVEN** an applied batch of ten created contacts
- **WHEN** two undos run at the same time and a third runs after both
- **THEN** one answers 200, the other and the third answer 409 `already_undone`, the ten contacts are deleted once and the audit log has one `import_undo` event
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-43 Undo is limited to the window and to applied batches
The claim SHALL require status `committed` or `partial` and an `applied_at` less than 7 days ago; an older batch answers 409 `undo_expired`, a `previewed` or `applying` batch 409 `not_applicable`, and nothing is written; a `partial` batch SHALL undo only its applied rows.

#### Scenario: IMP-43 old, previewed and partial batches
- **GIVEN** a batch applied 8 days ago, a previewed batch, and a `partial` batch with one applied and one `write_failed` row
- **WHEN** an admin undoes each
- **THEN** the answers are 409 `undo_expired`, 409 `not_applicable` and 200 (counts for the one applied row), and the first two batches and their records are unchanged
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-44 Undoing is for admins and the write is admitted
The route SHALL answer 401 without a session and 403 `forbidden` to a member or a viewer, SHALL allow an admin, and SHALL call the admission function for the person with action class `internal_write` before claiming, answering 403 `not_admitted` and leaving the batch unchanged when it does not run.

#### Scenario: IMP-44 no session, viewer, member, refused admission, admin
- **GIVEN** workspace A with a viewer, a member and an admin, and an applied batch
- **WHEN** an undo is made with no session, as the viewer, as the member, as the admin while admission cannot read the autonomy settings (admission refuses, fail closed), then as the admin with admission working
- **THEN** the answers are 401, 403 `forbidden`, 403 `forbidden`, 403 `not_admitted` with the batch still `committed`, and 200
- Test: `apps/api/src/capabilities/import/undo-routes.test.ts`

### Requirement: IMP-45 Bad ids and store failures answer a specific status and change nothing
The route SHALL answer 404 `not_found` for a non-uuid id before any query and for another workspace's batch, and 503 `unavailable` for a database failure, in which case the whole undo MUST roll back and the batch MUST keep its status; a validation problem MUST NOT answer 503.

#### Scenario: IMP-45 non-uuid, foreign batch and a failing write
- **GIVEN** an applied batch in workspace A with three created contacts, an admin of workspace B, and an admin of A with a pool whose write fails after the first record is deleted
- **WHEN** B undoes A's batch id, A's admin undoes `not-a-uuid`, then A's admin undoes the batch on the failing pool
- **THEN** the answers are 404 `not_found`, 404 `not_found` with no query run, and 503 `unavailable`, the batch is still `committed` and all three contacts still exist
- Test: `apps/api/src/capabilities/import/undo-routes.test.ts`

### Requirement: IMP-46 One audit event is written per undo
`undoBatch` SHALL write exactly one audit event with table `import_undo` and the batch id as row id in the transaction of the undo, and no cell text SHALL appear in it.

#### Scenario: IMP-46 one import_undo event
- **GIVEN** an applied batch of three created contacts
- **WHEN** an admin undoes it
- **THEN** `audit_events` has exactly one row with table `import_undo` and that batch id as `row_id`, operation `update`, actor kind `person`, holding no cell value
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-47 The import client turns every answer into a result
`createImportApi` SHALL call `POST /api/import/dry-run`, `POST /api/import/batches/:id/apply` and `POST /api/import/batches/:id/undo` with the session cookie, return `{ kind: "ok", value }` for 201, 200 and 200 respectively and `{ kind: "error", code, message }` otherwise, MUST NOT throw on a network failure or a body of the wrong shape, and MUST NOT put the response body text into a message.

#### Scenario: IMP-47 ok, each error status, a network failure and a malformed body
- **GIVEN** a fake fetch
- **WHEN** each call gets a valid body, 400 `invalid_mapping`, 413, 403, 404 `expired`, 409 `undo_expired`, 503, a rejected fetch and a 200 with `{}`
- **THEN** the first is `ok` with the parsed value, every other is an `error` with the server's code (or `network` or `malformed`) and a fixed message that does not contain the body text, and nothing throws
- Test: `apps/web/src/importApi.test.ts`

### Requirement: IMP-48 The page is for members and admins and is reachable from the nav
`/settings/import` SHALL render `ImportPage` inside the shell, and `WorkspaceHeader` SHALL show an "Import" link to it for members and admins only; a viewer who opens the path MUST see "Importing is for members and admins" and no request MUST be made.

#### Scenario: IMP-48 link and page by role
- **GIVEN** a viewer, a member and an admin
- **WHEN** the header is rendered for each and `Root` is rendered at `/settings/import` for each
- **THEN** only the member and the admin have the "Import" link, the member and admin see the file chooser, the viewer sees the refusal text and the fake API got no call
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-49 A file is checked in the browser before it is sent
`ImportPage` SHALL refuse a file over 10,485,760 bytes before reading it and a file that is not valid UTF-8, with a message each, SHALL make no request for either, and SHALL keep the CSV text in component state only.

#### Scenario: IMP-49 too large and not UTF-8
- **GIVEN** a file of 10,485,761 bytes, a file with bytes `61 2c 62 0a ff fe` and a small valid file
- **WHEN** each is chosen
- **THEN** the first shows the size message without being read, the second the encoding message, the third enables "Preview import", and no dry-run call was made for the first two
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-50 A template or a custom mapping decides what is sent
`ImportPage` SHALL offer the objects contacts, companies and deals and the templates Pipedrive, HubSpot and Custom mapping; a template SHALL send `template` and no `overrides`; Custom mapping SHALL list each header cell from `readCsvHeader` with a target select and SHALL send `overrides` keyed by column index and no `template`, with unmapped columns left out; if the header cannot be read it MUST say so and not send.

#### Scenario: IMP-50 HubSpot template, then a custom mapping with a custom field
- **GIVEN** a CSV with header `Full Name,Mail,Colour`, object contacts
- **WHEN** the person previews with HubSpot, then switches to Custom mapping, maps column 0 to `name`, column 1 to `email`, column 2 to the custom field `colour` and previews
- **THEN** the first request has `object: "contacts"`, `template: "hubspot"` and no `overrides`, the second has no `template` and `overrides` `{ "0": "name", "1": "email", "2": "custom.colour" }`, and an unreadable header (an open quote) shows a message and sends nothing
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-51 The preview shows counts, sample rows and the error codes
After a dry run `ImportPage` SHALL show the counts of rows, creates, updates and errors, the create and update sample rows as text, and each error row as its row number and code only, and SHALL offer "Apply import" only when creates plus updates is above zero.

#### Scenario: IMP-51 counts, samples, errors and an all-error file
- **GIVEN** a dry-run answer with counts `{ rows: 5, create: 2, update: 1, error: 2 }`, two create rows, one update row, two error rows `missing_required` (row 3) and `duplicate_in_file` (row 4), and a second answer with only error rows
- **WHEN** each is previewed
- **THEN** the first shows the four counts, the sample values, "Row 3: missing_required" and "Row 4: duplicate_in_file" and an enabled "Apply import"; a cell value containing `<b>x</b>` is shown as text; the second shows no "Apply import"
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-52 A refused or failed dry run says why and keeps the form
For each dry-run error the page SHALL show a specific message (`invalid_mapping`, `empty`, `malformed_csv`, `too_many_rows`, `invalid_encoding`, `too_large`, `not_admitted`, `unavailable`, network), SHALL keep the chosen file, object and mapping, and MUST NOT show a preview.

#### Scenario: IMP-52 invalid mapping and 503
- **GIVEN** a fake API answering `invalid_mapping`, then `unavailable`, then success
- **WHEN** the person previews three times without changing the form
- **THEN** the first two show different messages in an alert, no counts, the file name is still shown, and the third shows the preview
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-53 Apply runs once and shows the result
Pressing "Apply import" SHALL call apply for the previewed batch id once even if pressed twice, SHALL disable the button while the call runs, and on success SHALL replace the preview with the status and the `applied`, `skipped` and `failed` counts, saying that some rows were not applied when the status is `partial`.

#### Scenario: IMP-53 a double click applies once and a partial result is explained
- **GIVEN** a previewed batch and an apply call that resolves later with `committed` counts `{ applied: 2, skipped: 1, failed: 0 }`, and a second batch answering `partial` with `failed: 3`
- **WHEN** the person clicks "Apply import" twice quickly, then does the same on the second batch
- **THEN** apply was called once per batch with the batch id, the button was disabled while pending, the first result shows 2, 1 and 0, the second shows the partial notice with 3 failed, and the preview is gone
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-54 A failed apply is never shown as applied
On an apply error the page SHALL show the message for its code (`not_applicable`, `expired`, `forbidden`, `not_admitted`, `unavailable`, network), SHALL show no result counts and no undo button, and SHALL keep "Apply import" available only after `unavailable` or a network failure; after `not_applicable` or `expired` it SHALL offer "Start again".

#### Scenario: IMP-54 409, 404 expired and 503
- **GIVEN** apply answering 409 `not_applicable`, 404 `expired` and 503 `unavailable` on three previewed batches
- **WHEN** each is applied
- **THEN** each shows its own message and no counts or undo button; after the 409 and the 404 the apply button is gone and "Start again" is offered, after the 503 the apply button is enabled
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-55 An admin can undo an applied import after a confirmation
After a `committed` or `partial` result an admin SHALL see "Undo import"; pressing it SHALL open a confirmation that says records this import created and nobody touched are deleted, changed values are put back, and anything a person edited or linked is kept; only its confirm button SHALL call undo, and on success the page SHALL show the `deleted`, `restored`, `kept` and `missing` counts and each kept item with its reason, and remove the button. A member MUST NOT see the button.

#### Scenario: IMP-55 confirm, cancel, counts and the member view
- **GIVEN** an applied batch and an undo answer with counts `{ deleted: 2, restored: 1, kept: 1, missing: 0 }` and one kept item with reason `edited`
- **WHEN** an admin presses "Undo import", cancels, presses it again and confirms; and a member views the same result
- **THEN** cancel made no call, confirm made one call with the batch id, the counts and "edited" are shown and the undo button is gone, and the member has no "Undo import"
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-56 Undo that the server refuses ends the offer, a failure keeps it
For `undo_expired`, `already_undone` and `not_applicable` the page SHALL show a message and remove the undo button; for `unavailable`, `forbidden` and a network failure it SHALL show a message and keep the button, and it MUST NOT show undo counts for any error.

#### Scenario: IMP-56 expired window, already undone and a 503
- **GIVEN** undo answering 409 `undo_expired`, 409 `already_undone` and 503 `unavailable`
- **WHEN** an admin confirms the undo on three applied results
- **THEN** the first two show their messages and no button, the third shows its message and keeps "Undo import", and none shows undo counts
- Test: `apps/web/src/ImportPage.test.tsx`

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
