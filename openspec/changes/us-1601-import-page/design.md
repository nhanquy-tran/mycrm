## Decisions

- **Reads the file in the browser.** `File.arrayBuffer()` decoded with `TextDecoder("utf-8", { fatal: true })`; a file over 10,485,760 bytes is refused before it is read, bytes that are not UTF-8 are refused with a message; neither sends a request. The CSV text lives in component state only, never in storage, logs or URLs.
- **Custom mapping.** `readCsvHeader` returns the first record's cells (quotes, doubled quotes, `,` or `;` as IMP-02) or `null` when it cannot. With "Custom mapping" each header cell gets a target select (not mapped, the standard fields of the object, "Custom field" with a key input). The request sends `overrides` keyed by column index and no `template`. The server stays the judge: its `invalid_mapping` answer is shown, the page does not re-implement mapping rules. A template choice sends `template` and no overrides (unknown columns stay unmapped, IMP-08).
- **Template and object.** Template ids are `pipedrive`, `hubspot` or `custom`; object is `contacts`, `companies` or `deals`.
- **Preview.** Shows `counts` (rows, create, update, error), the `preview.create` and `preview.update` rows as text in table cells, and `preview.error` rows as row number and code only. Apply is offered only when `create + update > 0`. Values are React text, never HTML.
- **Apply.** One click calls apply once; the button is disabled while the call runs, so a double click makes one request. 200 shows `committed` or `partial` with `applied`, `skipped` and `failed`; the preview is replaced by the result.
- **Undo.** Shown only to admins (undo is admin-only), only after a `committed` or `partial` result in this session, until undone or refused. Pressing it opens a confirmation naming what happens: records this import created and nobody touched are deleted, changed values are put back, anything a person edited or linked is kept and listed. Confirm calls undo; 200 shows `deleted`, `restored`, `kept`, `missing` and the kept list with reasons. The 7-day window is the server's: `409 undo_expired` and `409 already_undone` remove the button and say why.
- **HTTP answers shown.** 400 `invalid_request`, `invalid_mapping`, `empty`, `malformed_csv`, `too_many_rows`, `invalid_encoding` each a specific text; 413 `too_large`; 401 sign in again; 403 `forbidden` / `not_admitted`; 404 `not_found` / `expired` (start again); 409 `not_applicable` / `already_undone` / `undo_expired`; 503 and network failure "try again"; unknown codes a generic text. Response bodies are never shown raw (they may derive from cell text).
- **Viewers.** The page shows "Importing is for members and admins" and makes no request; the nav link is hidden. The server also answers 403.
- **No API change.** Response shapes are those of IMP-17, IMP-26 and IMP-38.

## Wiring

Forms: file input plus object, template and mapping selects; "Preview import" calls `importApi.dryRun` (success: counts and sample rows; failure: the message for the code, the form stays filled). "Apply import" calls `apply` (success: result counts; failure: message, preview kept and retry offered only after 503 or a network failure). "Undo import" calls `undo` after the confirmation (success: undo counts; failure: message).
Navigation: nav link "Import" (members, admins) in `WorkspaceHeader`; route `/settings/import` in `Root` inside `Shell`. Styling uses the existing classes in `apps/web/src/styles.css` (`.page`, `.table`, `.filters`, `.button`, `.alert`, `.muted`, `.banner`, `.dialog`).

## Data model

None. No table, column or migration; no new stored data. Retention stays that of ADR-0014 and ADR-0015.

## Contracts

Reads the existing import responses. No shared type change; response types stay local to `importApi.ts` and are checked at runtime, a malformed body is an error result. No device API or extension impact.

## Failure modes

Each call (dry run, apply, undo) can fail by status or network: the page shows the message, keeps what is on screen and never shows a success state it did not receive. A failed apply is never shown as applied; a failed undo keeps the undo button unless the server said the window or the undo is over.

## Alternatives

Multipart upload: not chosen, the API takes JSON with the CSV text. Re-implementing mapping validation in the page: not chosen, the server's answer is authoritative.

## ADR impact

Follows ADR-0004 (people win, stated in the undo confirmation), 0014 and 0015. No new or changed ADR.
