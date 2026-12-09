# Design: facts panel

## Decisions a builder could get wrong

- **One route, two modes.** `GET /records/:table/:id/facts?cursor=&asOf=`. Without asOf: all facts of the subject, active and retired, ordered `(recorded_at desc, id desc)`. With asOf (ISO 8601 UTC timestamp ending in `Z`): only facts where `valid_from <= as_of and (valid_to is null or valid_to > as_of)`, same order. `table` is one of `contacts`, `companies`, `deals` (the fact subject types); the UI mounts only contacts and companies.
- **Keyset pagination** on `(recorded_at, id)`, page limit 50; the cursor is `<recorded_at as UTC microsecond ISO>_<uuid>`, validated by regex; a malformed cursor or `asOf` is 400. Response `{ items: FactEntry[], next: string | null }`.
- **Confidence comes from evidence.** `facts` has no confidence column (#173). For an `ai` fact the page left-joins `field_values` on `evidence_id` (same workspace) and returns confidence, model, source type and quote; a person fact returns `source: "person"` and no confidence. A missing evidence row returns the fact with null evidence fields, never an error. The join is a read of another capability's table, as #173 already does for its checks.
- **Errors:** non-uuid `:id` or `table` outside the allowlist: 404 before any query; subject not visible in the workspace (another workspace or deleted): 404 (plain select under RLS); no session 401; any database failure 503 with no value in the body.
- **Fact text is data.** The object may come from mail via AI; the panel renders it as React text, never as HTML, and nothing is logged.
- **Web.** The date picker is `<input type="date">`; the client sends asOf = end of the chosen day in UTC (`YYYY-MM-DDT23:59:59.999Z`). Retired facts render in `<del>` with their valid dates; current facts show the source ("Edited by a person", or AI with model and percent). Clearing the date returns to the full list.
- Rule 9: the route lives in `memory`, is exported through its `index.ts`, and `app.ts` mounts it like the evidence routes.

## Wiring

- Forms: the as-of date input calls the facts client with asOf; success shows the facts true that day under "As of <date>", failure shows an alert "We could not load facts." with Retry; there is no other form.
- Client wiring: `Root.tsx` gets an optional facts prop defaulting to the real facts client (like the evidence prop) and passes it to the contacts and companies pages, which pass it to their detail views. Without this the panel has no client in production.
- Navigation: the panel is a section of the existing contact and company detail pages (reached from the list pages); no new page or nav item. Styling uses `table`, `muted`, `alert` and `button secondary` from `styles.css`, plus `<del>`.

## Access

- Read: any workspace member; `facts_select` RLS on `app.workspace_id` (from #173).
- Write: none in this item.
- Filter: `workspace_id` by RLS plus `subject_type` and `subject_id` in the query.
- Volume: per-subject, page limit 50 with keyset cursor; no aggregate.
- Access columns: none changed.

## Data model

None. No table, column, grant or retention change; it reads the #173 `facts` table and `field_values`.

## Contracts

New shared types `FactEntry` (id, predicate, object, valid from and to, retired at, source, and for AI facts confidence, model, source type, quote) and `FactsPage`. Additive only; no device API or extension impact.

## Failure modes

- Database error on the subject check or the page: 503, nothing returned (fail closed).
- Evidence row not readable: the fact is listed without evidence fields; the panel shows the source as AI without a percent.
- Non-200 or network failure in the client: alert with Retry; a failed "load more" keeps the loaded rows and shows an error.
- No tenant set: RLS returns no subject, so 404.

## Alternatives

- Reuse the #173 as-of query only: cannot list retired facts or paginate, so struck-through history would be missing.
- Add a confidence column to `facts`: a migration on a just-specced table that duplicates evidence data; rejected.

## ADR impact

Follows ADR-0004 (source and confidence shown) and ADR-0006 (retired facts shown, not hidden). No new ADR.
