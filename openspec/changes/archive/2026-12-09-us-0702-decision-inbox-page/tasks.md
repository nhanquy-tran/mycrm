# Tasks

## 1. Tests first (titles start with the requirement ID)

- [x] 1.1 `apps/web/src/api.test.ts`: DEC-40.
- [x] 1.2 `apps/web/src/InboxPage.test.tsx`: DEC-41 to DEC-46.
- [x] 1.3 `apps/web/src/WorkspaceHeader.test.tsx` and `apps/web/src/Root.test.tsx`: DEC-47 (count and refresh), DEC-48.

## 2. Web

- [x] 2.1 `apps/web/src/api.ts`: `createProposalsApi` with list and decide.
- [x] 2.2 `apps/web/src/InboxPage.tsx`: rows with class, summary, quote and source; Load more; class filter; selection; batch approve and reject; per-row results; load, batch and empty states; viewer message.
- [x] 2.3 `apps/web/src/Root.tsx`: `/inbox` route and the proposals client; `apps/web/src/WorkspaceHeader.tsx`: "Inbox" link with the pending count for admins and members, re-read after a batch through a callback from `Root.tsx` to the inbox page.
