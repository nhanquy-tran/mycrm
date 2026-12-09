# Design: pipeline kanban

Builds on #58 (`PATCH /records/deals/:id` accepts `stageId` as uuid or null; 400 `link_not_found`, 404, 403, 503; lists `{ deals, next }` and `{ stages, next }`) and #60 (`createRecordsApi`, ok/error result, `.page`/`.alert`/`.muted` styling).

- **Loading:** stages first page (limit 100, pipeline order), then deals pages (limit 100) newest first; "Load more" appends the next deals page. A failed first load shows an alert with Retry; a failed load-more keeps the cards. Stated limit: one page of 100 stages.
- **Grouping:** by `stageId`; a deal whose stage is null or not in the loaded stages goes in "No stage". Null amount or company renders empty, never "null".
- **Move is optimistic with rollback.** The card moves at once; `moveDeal` sends only `{ stageId }` (null for "No stage"). On success the card takes the response; on any failure (400, 404, 503, network) the card returns to its previous column and an alert names the deal. Moving to the current stage sends nothing. The select is disabled while its request is in flight, so a response cannot overwrite a newer move of the same card. Concurrent edits by others are last-write-wins, as for any deal PATCH.
- **Roles:** the select is hidden for viewers; the API's 403 (REC-27) is the enforcement.
- **No data model change:** a stage move is an ordinary deal update, already audited with actor kind `person` by #58 (REC-22).

## Wiring

- Forms: the "Move to" select per card calls `moveDeal`; success keeps the card in its new column, failure restores it and shows an alert.
- Navigation: `Root` mounts `PipelinePage` at `/pipeline`; the header link "Pipeline" reaches it; each card links to `/deals/:id`.

## Access

- Read: every signed-in role via the #58 GET routes; RLS limits rows to the session workspace.
- Write: members and admins via the #58 PATCH; viewers are refused by the API.
- Filter: no workspace id is sent; the session workspace applies in the API.
- Volume: deals can pass 1000; the board reads at the API limit of 100 and grows only through "Load more"; no aggregate.
- Access columns: none in the web.
