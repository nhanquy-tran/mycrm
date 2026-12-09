## Decisions

- **Pure module.** Nothing here reads a file, the network or the database, so there is no tenant, no HTTP status and no admission call. Functions return results shaped `{ ok: true, ... } | { ok: false, code }`; they never throw on bad input (fail closed: an unreadable file yields no rows).
- **Input** is `string | Uint8Array`. Bytes are decoded as strict UTF-8 (invalid bytes give `invalid_encoding`); a leading BOM is dropped. Size is checked on the byte length before parsing.
- **File codes** from `parseCsv`: `empty` (no header or no data row), `too_large` (over 10 MiB = 10,485,760 bytes), `too_many_rows` (over 20,000 data rows; exactly 20,000 is accepted), `malformed_csv` (a quote left open at end of input, or a quote inside an unquoted field), `invalid_encoding`.
- **Delimiter** is `;` when the header line, outside quotes, has more `;` than `,`; otherwise `,`. It is returned so a caller can show it.
- **Rows** are arrays of strings. Blank lines between records are skipped. A row with a different cell count from the header is kept and reported by `mapRows` as `column_count`.
- **Targets** per object: contacts `first_name, last_name, name, email, phone, title, company_name`; companies `name, domain`; deals `name, amount, stage_name, company_name, contact_name`; plus `custom.<key>` with key matching `^[a-z][a-z0-9_]{0,39}$` (same rule as custom field definitions). `name` on contacts is split at the first space into first and last name. Names such as `company_name` are references to resolve in a later change, not ids.
- **Templates** match header cells case-insensitively after trim. Pipedrive: `Person - Name`, `Person - First name`, `Person - Last name`, `Person - Email - Work`, `Person - Phone - Work`, `Person - Job title`, `Person - Organization`, `Organization - Name`, `Organization - Address` (listed as unknown, no company address field), `Deal - Title`, `Deal - Value`, `Deal - Stage`, `Deal - Organization`, `Deal - Contact person`. HubSpot: `First Name`, `Last Name`, `Email`, `Phone Number`, `Job Title`, `Company Name`, `Name`, `Company Domain Name`, `Domain Name`, `Deal Name`, `Amount`, `Deal Stage`, `Associated Company`, `Associated Contact`. Each template is one object per source; `detectTemplate` scores each template by matched columns and returns the highest, `null` when none matches at least two columns or when two tie.
- **Overrides** (`{ column index -> target }`) replace the template for that column; they are how a user maps a custom field or fixes a column. A column mapped by neither is listed in the result as unknown and its cells are ignored.
- **Amount** accepts `^-?\d{1,12}([.,]\d{1,2})?$` after removing spaces and a leading `$` or `€`; a `,` decimal becomes `.` and the result has two decimals (`99,5` gives `99.50`). Negative or unparseable gives `invalid_value`. Thousands separators and currency codes are not guessed.
- **Required per object**: a contact needs a first name (or a `name`), a company needs `name`, a deal needs `name`; otherwise `missing_required`. Empty or whitespace cells become absent fields, never empty strings.
- **Privacy:** `RowError` carries row number, column index and code only, never cell text; nothing is logged. CSV text is data and is never interpreted as instructions.
- **No new library.** A CSV package would add a supply-chain risk for a small, well-specified grammar, and we need the limits and delimiter rules inside the reader.

## Data model

None. No table, column, schema change, retention or stored data; the output lives in memory for the call.

## Contracts

Types are exported from the capability `index.ts` only: `ColumnMapping`, `MappedRow`, `RowError`. No change to `packages/shared`; a later change that adds routes can lift them.

## Failure modes

No external call and no store. The only failure is bad input, answered with a code (above); a partial row problem never drops the other rows. Memory is bounded by the 10 MiB and 20,000-row limits, checked before and during parsing.

## Alternatives

Using a CSV package was rejected (extra package, limits enforced after parsing). Reading the whole file without a delimiter rule was rejected because European exports use `;`. Guessing unknown columns by fuzzy name was rejected: the story says unknown columns are listed.

## ADR impact

None. Follows ADR-0003 (templates use the vendors' documented export column names only; no competitor code) and rule 6 (mail and file text is data).
