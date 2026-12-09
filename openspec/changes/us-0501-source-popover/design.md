# Design: source popover

Builds on #64 (the evidence store, its record table list, `field_values`) and #59 (detail views, the ok/error client pattern).

- **Only evidence for the value on screen is shown.** The ledger holds AI values only; a person's edit through the records API is not in it (US-0502 adds that). The popover shows evidence only when the newest ledger `value` equals the field's displayed value (both trimmed); otherwise it says "No AI source recorded for this value." A stale AI quote is never presented as the source of a person's value (ADR-0004: people win).
- **The route returns the newest value only** (the first row of the store read), as `{ value: FieldEvidenceView | null }`. History is US-0503.
- **Route statuses:** missing or blank `field` (or longer than 100 characters), a `recordTable` outside the store's record table list or a non-uuid `recordId` → 400 `invalid_request` before any query; no evidence row → 200 `{ value: null }`; another workspace's record → 200 `{ value: null }` (RLS hides rows; no existence leak); no session 401 (session middleware); database failure → 503 `unavailable`. Read needs role `viewer` (GET default). The workspace comes from the session, never the query.
- **`confidence` is a number 0–1; the popover shows it as a whole percent** (0.9 → "90%"); `createdAt` is shown as a local date and time.
- **Quotes are mail text, so they are data.** Rendered as plain text only (no HTML, markdown or links), the response is `cache-control: no-store`, and the quote never reaches logs or errors.
- **The popover loads on click, not with the page.** One request per open; a failed request shows an inline alert with Retry and leaves the page working. The button is a real `<button>` with `aria-expanded`; Escape and a second click close it.
- Styling reuses `.button`, `.alert` and `.muted`; plus at most one `.popover` rule in `styles.css`. No new ADR; follows ADR-0001, ADR-0004, ADR-0007 (no model call here).

## Wiring

- Forms: none; the "Why?" button calls `createEvidenceApi` and shows the evidence on success, or an alert with Retry on failure.
- Navigation: no new page; the button sits beside each field on the `ContactsPage` and `CompaniesPage` detail views.

## Access

- Read: any signed-in role through `GET /evidence/value`; the RLS select policy on `field_values` limits rows to the session's workspace.
- Write: none.
- Filter: every read runs in the workspace context from the session, plus `record_table`, `record_id` and `field`.
- Volume: one record field's rows read, one returned; a field holds a handful of values.
- Access columns: none changed.

## Data model

None. No table, column or migration; `field_values` is #64's (owner: evidence).

## Contracts

- `FieldEvidenceView` in `@mycrm/shared`: `{ value: string | null; quote: string; model: string; task: string; sourceType: "message" | "event" | "transcript" | "note"; confidence: number; createdAt: string }`. Response `{ value: FieldEvidenceView | null }`. Additive; no extension or device contract.

## Failure modes

- Store or database failure: 503, the popover shows the alert; nothing is cached.
- Invalid query: 400 before any query.
- Evidence missing or value mismatch: shown as "No AI source", never as a guess (fail closed).

## Alternatives

- Embed evidence in the contact and company GET responses: one fewer request, but it changes #57's routes and loads evidence for every field on every page view. Rejected.
- Show the newest evidence regardless of the displayed value: simpler, but misattributes a person's edit to the AI.

## ADR impact

Follows ADR-0001 and ADR-0004; no new or changed ADR.
