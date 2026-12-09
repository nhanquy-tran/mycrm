Depends on: #169
Touches: decisions, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/api.ts

Story: US-0702
Feature: F-07
Implements #170

# Decision inbox page: list, filter by class, batch approve and reject

## Why

US-0702: a member wants one inbox for every proposal so reviewing takes minutes a day. #169 (change us-0702-decision-inbox, with its evidence-quote amendment, PR #235) delivers the proposals store, `GET /proposals` and the approve and reject routes. This item gives them a page and a header link with the pending count.

## What changes

- New page `/inbox` (`InboxPage.tsx`) for members and admins: pending proposals newest first, each with its action class, summary, evidence quote (plain text) and source type, a checkbox, and Load more by cursor.
- A class filter over the loaded rows, in the browser.
- Approve selected and Reject selected send one batch call to #169's `POST /proposals/approve` or `POST /proposals/reject` (at most 50 ids) and show the result per row.
- A web client `createProposalsApi` in `api.ts`, the `/inbox` route in `Root.tsx` and an "Inbox" header link with the pending count for members and admins.

## Out of scope

- Any API, table, column or migration change: the evidence quote is added to the proposals store and the proposal view by the #169 amendment, not here.
- Undo and "who decided" (#171, US-0703).
- A server-side class filter or count route; live refresh of the count.
- Viewing decided proposals, single-item approve buttons and keyboard shortcuts.
