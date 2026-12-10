## Decisions

- A quote is removed when it is `null`, whatever `quoteRemoved` says; `quoteRemoved` is not required. A non-null quote is shown as today (plain text). A blank string in a proposal stays malformed (fail closed); elsewhere it renders as before.
- Text is exactly `Source removed`, in a `<p className="muted">`, never a `blockquote`, so no empty quote box shows.
- Popover: the value-matches-evidence check (EVD-55) runs first; only a matching value with a null quote shows "Source removed" plus model, confidence and time.
- Types come from `@mycrm/shared` as #287 changes them (`quote: string | null`, `evidenceQuote: string | null`); this change adds no shared type.

## Data model

None. No table, column or migration; no new stored or logged data.

## Contracts

Reads #287's shared types (`quote: string | null`, `evidenceQuote: string | null`, `quoteRemoved` on field evidence). The web accepts both null and string, so it works before and after #287; it is released with #287.

## Failure modes

No new external call. A malformed proposals body (blank, numeric or missing quote) is still an error result and the inbox shows its existing error state; a failed evidence load keeps its alert and Retry. A null quote never shows text.

## Alternatives

Requiring `quoteRemoved: true` alongside null was not chosen: proposals and history entries do not carry it, and a null quote must never render as an empty quote box.

## ADR impact

Follows ADR-0004 (as amended by #287: quotes are deleted, the value stays). No new or changed ADR.

## Wiring

Forms: None. The inbox approve and reject handlers are unchanged and work on a row with a removed quote.
Navigation: None. No new page.

## Access

None. No stored data is read or written; the web only renders what the API returns.
