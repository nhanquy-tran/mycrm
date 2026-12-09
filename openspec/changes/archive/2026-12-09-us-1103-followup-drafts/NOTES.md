# Notes

## Summary

- `records`: `getDealFollowUpContext` (deal, stage, contact first name and email, 5 newest notes) under RLS; null when the deal is absent.
- `capture`: `listSentStyle` reads the 5 newest released mails whose sender is the member's own connected mailbox address (sets `app.user_id` for the `mailbox_connections` policy).
- `briefs`: `followUpTask` (`followup-draft`, mid tier), `draftFollowUp` (cuts notes to 300 and samples to 200 characters, re-validates the output, any failure is a plain failure), `proposeFollowUp` (calls the injected `proposeSendMail` with the contact as the only recipient and instruction evidence on the deal). `followUpRoutes` has the two member routes.
- `main.ts` mounts the routes with the real `proposeSendMail` and `listSentStyle`. `sentStyle(userId)` has no workspace argument (fixed by the tests), so a small middleware on `/briefs/deals/*` puts the session workspace in `AsyncLocalStorage` for it.
- Verification: BRF-20 to BRF-26 and BRF-28 in `followup.test.ts`, BRF-27 and BRF-29 in `followup.db.test.ts` (ran against Postgres, passing). `npm run check` and `npm run build` pass. `pack-gates.sh` and `module-check.mjs` were refused by the sandbox in this session, so they were not run.
- Review fix: `followUpInput` masks every address in the deal name, stage name, contact first name, note text and sample subjects and snippets as `[email]` before cutting (the Ask helper `maskEmails`, exported from `ask/index.ts`). New scenarios `BRF-21 addresses inside notes and sent samples are masked` and `BRF-21 addresses in the deal name, stage and contact name are masked`; the existing BRF-21 assertion now expects the injected note in its masked form, since the raw `evil@x.com` contradicted the requirement.
- The propose evidence uses the field name `evidenceQuote` (the real `SendMailInput`), not `quote` as the design text says.

## Docs to update

- None.

## Follow-up

- Sending after approval: the delivery worker (#248).
- Owner to confirm: the draft recipient is only the deal's contact.
- Feature-map row for US-1103 is added by the completion review once built.
