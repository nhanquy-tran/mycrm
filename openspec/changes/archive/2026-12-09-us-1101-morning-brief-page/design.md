## Decisions

- The page only reads `GET /api/briefs/today`; the fields it uses are listed under Contracts and are owned by #188. Task rows link by the task's contactId, companyId or dealId (precedence contact, company, deal, as on the tasks page); a task with no link id shows no link. Deal rows link to `/deals/<id>`.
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

Consumes the #188 response unchanged; no shared type or API change. The fields are defined in the #188 design (owner) and restated here:

- Response: { generatedAt, truncated, tasks, atRisk }, `truncated` a boolean, `tasks` and `atRisk` arrays.
- Task: { id, title, dueAt, dealId, contactId, companyId }; the link ids are null except one.
- At-risk deal: { id, name, stageName, companyName, amount, reasons, lastActivity: { kind, at } | null, reason, reasonSource }; reasonSource is not shown.

The client maps a 200 body whose `tasks` or `atRisk` is not an array, or whose `truncated` is not a boolean, to unavailable, so no notice or list renders from bad data.

## Failure modes

The one external call is the brief request: 401 to sign-in, any other failure an alert with Retry and no partial data.

## Alternatives

Keep the welcome page and add a separate `/brief` page: rejected, the issue makes the brief the home screen.

## ADR impact

None. Follows ADR-0004 (the page shows the sentence the API cited) and treats mail-derived text as plain text.

## Lead decisions

- Task fields (architect finding on PR #201): this PR adds the task field list to the #188 design's Contracts, as the owner, and restates it here. The fields are the task table's own columns, so #188 adds no new data; the architect's suggested `overdue` flag is left out because the page does not use it (the API already orders overdue first). No owner decision needed.
