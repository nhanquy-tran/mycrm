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
