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
