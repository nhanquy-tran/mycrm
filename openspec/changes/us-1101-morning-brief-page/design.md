## Decisions

- The page only reads `GET /api/briefs/today` (shape in the #188 design). Task rows link by the deal, contact and company ids on the brief's task view (precedence contact, company, deal, as on the tasks page); a task with no link shows no link. Deal rows link to `/deals/<id>`. If #188's built task view lacks the title, due time or link ids, add them there, not here.
- Reason codes render as fixed labels (`no_activity` "No activity for 14 days", `stage_stale` "Stage unchanged for 21 days", `overdue_tasks` "Overdue task"); an unknown code is skipped. The reason sentence is shown as text, never HTML. The reason source is not labelled.
- A null last activity shows "No recorded activity". A null amount shows nothing.
- When the response says it was truncated the page shows "More deals may be at risk than are shown." (lead decision on #198).
- Every role, viewers included, sees the page (read only).
- Errors: 401 navigates to `/sign-in`; 503, a malformed body or a network failure shows an alert "We couldn't load your brief." and a Retry button, with no partial list.
- No proposals count (see proposal, out of scope).

## Wiring

Forms: none; the only control is Retry, which calls `GET /api/briefs/today` again. After success the lists show; after failure the alert stays.
Navigation: `/` renders the brief inside the shell; the header gets a "Brief" link to `/`; rows link to `/contacts/<id>`, `/companies/<id>` and `/deals/<id>`. Styling reuses the `page`, `table`, `alert`, `muted` and `button` classes from `styles.css`.

## Access

- Read: any signed-in member through the existing route. Write: none. Filter: the workspace session. Volume: at most 50 tasks and 20 deals from the API. Access columns: none.

## Data model

None. No table, no migration; nothing stored or logged.

## Contracts

Consumes the #188 response unchanged; no shared type or API change. The page rejects a body without the task and at-risk lists as unavailable.

## Failure modes

The one external call is the brief request: 401 to sign-in, any other failure an alert with Retry and no partial data.

## Alternatives

Keep the welcome page and add a separate `/brief` page: rejected, the issue makes the brief the home screen.

## ADR impact

None. Follows ADR-0004 (the page shows the sentence the API cited) and treats mail-derived text as plain text.
