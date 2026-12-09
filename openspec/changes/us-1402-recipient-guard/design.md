# Design

- **Builds on #172.** `proposeSendMail`, `sendMailHandler`, the `existingContactEmails` lookup and its injection from `apps/api/src/main.ts` come from #172 (files are created there, so they are not in `Touches`). `guardRecipients(client, recipients, deps)` takes the same injected lookup `(client, emails) => Promise<string[]>`; `main.ts` does not change. DEC-61 and DEC-66 keep their outcomes; only the code behind them moves. #191 (agent tokens) is not called by this code: tokens will call the guard when built, so it is not a dependency.
- **Parsing (`parseMailbox`).** An entry is either `addr` or `Name <addr>`. Trim, take the text inside the one pair of `<>`, lower-case. `invalid_request` when the entry is empty, has CR or LF, more than one `<` or `>`, a comma or semicolon, an `@` in the display name, or the address is not `local@domain` without spaces. Total across to, cc and bcc: 1 to 5 after de-duplication (matches the outbox limit of #172). Matching is `lower(btrim(email))` equality in the lookup; no plus-address or domain folding.
- **No override.** The function signature has no flag. Callers pass only the three lists; extra keys on `proposeSendMail` input are `invalid_request`. Roles and actors (person, AI, agent) are treated alike.
- **Result.** `{ ok: true, recipients: VerifiedRecipients }` or `{ ok: false, error }` with `invalid_request`, `recipient_not_contact` or `unavailable`. The error carries no address text. Order: parse, then lookup, then compare.
- **Fail closed.** A lookup that throws gives `unavailable`; an RLS context with no workspace returns no contacts, so every send is refused. If the audit insert of a refusal throws, the answer is still a refusal (`unavailable`), never `ok`.
- **Audit.** `recordRefusedSend(client, actor, reason)` inserts into `audit_events` (table_name `send_guard`, operation `insert`, row_id a fresh uuid, changed_columns `[reason]`, the actor from the request, no addresses, no subject). It writes on the passed client: `proposeSendMail` returns a result instead of throwing, so the caller's transaction keeps the row. In `sendMailHandler` a refusal throws `StaleProposalError('recipient-unknown')`, the handler savepoint rolls the audit row back, and the refusal stays on record as the rejected proposal's reason (audited by the proposals trigger, #169).
- **Routes.** None added. When a route calls this later: malformed input 400, stranger 422 `recipient_not_contact`, lookup failure 503.
- **Empty fields.** Empty or null lists are `invalid_request`; a contact with a null email never matches.

## Data model

None. No table, column or migration; `audit_events` already allows the app role to insert (ADR-0010). Retention follows the audit log; no address is stored.

## Access

- Read: the guard reads contact emails through the #172 lookup, scoped by the `records` RLS policy to `app.workspace_id`; it returns only the matching subset.
- Write: the only write is one `audit_events` insert per refusal (ADR-0010 policy: app role insert in its own workspace).
- Filter: `workspace_id = app.workspace_id` (RLS); no caller-supplied workspace.
- Volume: at most 5 addresses per call, one query.
- Access columns: none added; `audit_events` rows cannot be updated or deleted.

## Contracts

`packages/shared`: `VerifiedRecipients` (branded) and the guard input and error types. #172's error values are unchanged.

## Failure modes

Lookup error: `unavailable`, nothing stored or sent. Audit insert error: refusal stands, `unavailable`. Unknown workspace context: refused.

## Alternatives

- Keep the check inside each caller (as #172 does): rejected, each new path (agent, MCP, REST) could forget or weaken it.
- Check only in the delivery worker: rejected, strangers would still be proposed and shown to approvers; the worker also calls the guard, so both ends hold.
- A new `refused_sends` table: rejected, `audit_events` already records who and when without a migration or ADR.

## ADR impact

Follows ADR-0005 (one admission path, external sends need a person), ADR-0004, ADR-0010 (append-only audit), ADR-0012 (outbox). No new ADR.
