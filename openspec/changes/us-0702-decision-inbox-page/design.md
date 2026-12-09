# Design

## Decisions

- One page, `InboxPage` in `apps/web/src/InboxPage.tsx`, given the session role and a `ProposalsApi`, like the autonomy page. It loads `GET /api/proposals?status=pending&limit=50` and follows the cursor with Load more; rows are appended in API order (newest first) and a row already shown is not added twice.
- Each row shows the class label (the eight ADR-0005 labels the autonomy page uses; an unknown class shows its raw name), the summary, the evidence quote in a `blockquote` and the source type (Message, Event, Transcript, Note, and Typed request for the amendment's `instruction` source; an unknown type shows its raw name). Summary and quote are rendered as React text only: never as HTML, never as links, never read as instructions (mail is data, ADR-0004).
- Class filter: a select with "All classes" and the eight classes, applied in the browser to the loaded rows (lead decision Q2). Changing the filter clears the selection of rows it hides, so a batch never decides a row the person cannot see. Load more stays available while a filter is on.
- Selection and batch: a checkbox per row and "Select all shown". Approve selected and Reject selected are enabled for 1 to 50 selected rows; above 50 they are disabled with "Select at most 50 at a time." (the #169 batch limit). While a batch is in flight both buttons and the checkboxes are disabled, so one click sends one request.
- Batch result per id: `done` and `rejected` remove the row; `not_pending` and `not_found` remove the row and add "Some items were already decided." once; `stale` (PR #235: the handler found the proposal out of date and #169 rejected it) removes the row and adds "Some items were out of date and were rejected." once; `refused` keeps the row with "You can't approve this action."; `no_handler` keeps it with "This action can't run yet."; `failed`, and any outcome string the page does not know, keep it with "Couldn't complete. Try again."; kept rows stay selected. An unknown outcome is handled per row, never as a failed batch.
- Batch failure (any non-200 or network error): every row and the selection stay, and the page shows "Couldn't save your decisions. Please try again." A retry is safe: #169 answers `not_pending` for an id decided meanwhile.
- Load failure (non-200, a body without a rows array, or a network error) shows "We can't load the inbox right now." with Retry and no rows; a failed Load more keeps the loaded rows and shows the same message beside Load more.
- Empty: "Nothing waiting for you." with no buttons.
- Viewers: the page shows "Only members and admins can review proposals." and makes no API call; #169's 403 is the real gate.
- Header count (lead decision Q2): the header gets the proposals client; for members and admins it calls the list once with `status=pending&limit=100` and shows "Inbox (n)", "Inbox (99+)" when 100 rows come back, and plain "Inbox" for 0 or any failure (never a false zero). Viewers get no link and no call. The count is read on each page load and again after every batch on `/inbox` that answered 200: `Root.tsx` passes the inbox page an on-decided callback that makes the header re-read the count. No polling; decisions made in another tab show after a reload.
- Client: `createProposalsApi(fetchFn)` with list (optional cursor and limit) and decide (approve or reject, ids). It answers ok only for a 200 with a well-formed body (for decide: a results array of id and outcome strings; the outcome value itself is not checked, so a newer outcome does not fail the batch); every other status, a bad body or a network error is an error result, and it never throws. Rows are #169's shared `ProposalView` with the evidence quote field the #169 amendment adds; the client follows #169's list body as built.
- Docs to update: none.

## Lead decisions

- Q1 (option A): the evidence quote is a NOT NULL, non-blank column on `proposals`, required by #169's create function and returned in `ProposalView`. Changed plan: it is added by an amendment to #169's change us-0702-decision-inbox (PR #235, branch spec/169-amend, for issue #169), not by this change. This change is web-only, reads the quote from `ProposalView` as that amendment defines it, and depends on #169 with the amendment.
- Field contract this page relies on, as PR #235 states it: column `proposals.evidence_quote` text NOT NULL, non-blank; in `ProposalView` the field `evidenceQuote`, a non-empty string, never null. A row whose quote is missing or blank in the answer is treated as a malformed body (load error), never shown without its evidence.
- Build order: this change is built only after #169 is built with the amendment merged into the us-0702-decision-inbox change; the scheduler holds it on `Depends on: #169`, and #169 is not built before the amendment lands (lead's plan).
- Q2: class filter in the browser over the loaded pages; the header count is the pending rows of the first page of 100, "99+" when the page is full; no count route.
- Approve and reject go through #169's batch routes. Undo is #171, not here.
- Q3: #169 is the API issue of change us-0702-decision-inbox (its proposal says Implements #169).

## Wiring

- Forms: the inbox selection form; Approve selected calls the client's decide (POST `/api/proposals/approve` with `{ ids }`) and Reject selected POST `/api/proposals/reject`; on 200 decided rows disappear and kept rows show their per-row message; on failure rows and selection stay and an `.alert` says "Couldn't save your decisions. Please try again." The class filter is a select with no server call.
- Navigation: `/inbox` is a new route in `Root.tsx` inside the signed-in shell; `WorkspaceHeader.tsx` gets an "Inbox" link with the count for admins and members, after Autonomy. Styling uses `.page`, `.filters`, `.table`, `.muted`, `.alert` and `.button` from `styles.css`.

## Access

- Read: members and admins through #169's `GET /proposals`, limited to the session's workspace by its RLS policy; the page and header make no call for a viewer.
- Write: members and admins through #169's batch routes; the page sends only ids, never a decider, time, workspace or status.
- Filter: the workspace comes from the session; the class filter runs in the browser and decides nothing about access.
- Volume: 50 rows per page on the inbox, 100 for the header count; no read passes 1000 rows.
- Access columns: none new.

## Data model

None. No table, column or migration in this change; the evidence quote column comes with the #169 amendment.

## Contracts

- Uses #169's shared `ProposalView` (with the amendment's evidence quote) and `ProposalStatus`; adds no shared type.
- Web client type in `api.ts`: `ProposalsApi`; list answers ok with rows and the next cursor, or error; decide answers ok with #169's per-id results, or error.
- No API route change, no extension or device API.
- Other open changes also append to `Root.tsx`, `WorkspaceHeader.tsx` and `api.ts` (append-only files); the order does not matter, each adds its own route, link and client.

## Failure modes

- List fails: load error with Retry and no rows, so nothing can be selected from stale data; a failed Load more keeps what was shown.
- Batch fails or the network drops: rows and selection stay; a retry is answered `not_pending` for ids decided meanwhile, so nothing is decided twice (#169's guarded update).
- A row fails inside a batch (`refused`, `no_handler`, `failed`): it stays pending and listed with its message; the others are removed.
- Header count fails: plain "Inbox", no number.

## Alternatives

- A count route and a server-side class filter on `GET /proposals`: exact numbers, but an API change for a page; the lead chose the browser filter and first-page count.
- One request per selected row: up to 50 requests and partial states the batch route already handles.
- Showing only the source label without the quote: does not meet the issue text (lead decision Q1).

## ADR impact

Follows ADR-0004 (the evidence quote is shown with every proposal, as data) and ADR-0005 (deciding goes through #169's routes, which run admission). No new or changed ADR.
