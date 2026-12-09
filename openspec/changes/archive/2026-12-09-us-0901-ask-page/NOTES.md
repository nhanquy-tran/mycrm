# Notes

- Docs to update: none.
- Order: build after #181 is merged (the API and `AskAnswerView`). The feature map row for US-0901 is updated by the completion review.
- Archive after #181: ASK-10..18 are ADDED to the `ask` capability; the Purpose here matches the one #181 creates.
- Summary: `createAskApi` (ASK-10, `api.test.ts`), `AskPage` with `citationHref` (ASK-11..17, `AskPage.test.tsx`), `/ask` route in `Root.tsx` and "Ask" header link before Contacts (ASK-18, `Root.test.tsx`, `WorkspaceHeader.test.tsx`). `npm run check` and `npm run build` pass. `pack-gates.sh` was not run: the shell denied that command.
- Notes, facts and mail sources are not links: no web page exists for them. Follow-up when such pages exist.
