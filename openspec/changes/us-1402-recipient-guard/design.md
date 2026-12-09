# Design

- **Builds on #172.** `proposeSendMail`, `sendMailHandler`, the `existingContactEmails` lookup and its injection from `apps/api/src/main.ts` come from #172. `guardRecipients(client, input, deps)` takes the same injected lookup `(client, emails) => Promise<string[]>` and one more injected function, the refusal writer (see Audit); `main.ts` wires it next to the lookup. DEC-61 and DEC-66 keep their outcomes; only the code behind them moves. #191 (agent tokens) is not called by this code: tokens will call the guard when built, so it is not a dependency (see Lead decisions).
- **Input.** `{ to, cc, bcc, actor }`. `actor` is required and checked with the same rule the workspace transaction applies to actors (kind `person` or `agent` with a uuid id, or `system` with a null id); anything else is `invalid_request` before any lookup. `proposeSendMail` passes the caller's actor; `sendMailHandler` passes the approver (`person`, the proposal's `decided_by`).
- **Parsing (`parseMailbox`).** An entry is either `addr` or `Name <addr>`. Trim, take the text inside the one pair of `<>`, lower-case. `invalid_request` when the entry is empty, has CR or LF, more than one `<` or `>`, a comma or semicolon, an `@` in the display name, or the address is not `local@domain` without spaces. Total across to, cc and bcc: 1 to 5 after de-duplication (matches the outbox limit of #172). Matching is `lower(btrim(email))` equality in the lookup; no plus-address or domain folding.
- **One reader, one stored form.** `proposeSendMail` drops the address part of #172's validation (trim, lower-case, de-duplicate, 1 to 5, no CR or LF); it passes its `to` list to `guardRecipients` unchanged and writes `to_emails` from the returned `VerifiedRecipients` only (the normalised `local@domain` strings, in first-seen order), never from its input. So `Ann Lee <ANN@x.com>` is stored as `ann@x.com`. Subject, body, evidence and sender checks of #172 stay as they are. `sendMailHandler` reads the stored `to_emails` of the `awaiting` row and passes them to `guardRecipients` as To; it never re-reads the proposal input. The part (b) sender reads the same column, so all three steps see one string per recipient.
- **No override.** The function signature has no flag. Callers pass only the three lists and the actor; extra keys on `proposeSendMail` input are `invalid_request`. This includes `cc` and `bcc`, which the outbox does not store yet: the #172 input type in `packages/shared` keeps `to` only, and the #190 draft route already sends `to` only, so neither changes shape. Every actor kind (`person`, `agent`, `system`) and every role is treated alike.
- **The brand is a compile-time marker.** `VerifiedRecipients` is a TypeScript brand, so any caller can cast a plain array to it; the type documents the rule but does not enforce it at run time. The run-time proof is a test per send path that the guard was called: SAF-17 for proposal and approval, and the part (b) sender's own scenario must prove that it calls the guard just before delivery, not only that it accepts the type.
- **Result.** `{ ok: true, recipients: VerifiedRecipients }` or `{ ok: false, error }` with `invalid_request`, `recipient_not_contact` or `unavailable`. The error carries no address text. Order: actor and parse, then workspace, then lookup, then compare, then (on a stranger) the refusal write.
- **Workspace.** The guard reads `app.workspace_id` from the passed client. None set: `unavailable` with no lookup and no write (there is no workspace to audit against), so every send is refused.
- **Fail closed.** A lookup that throws gives `unavailable`. If the refusal write throws, the answer is still a refusal (`unavailable`), never `ok`.
- **Audit, committed on its own.** `recordRefusedSend(pool, workspaceId, actor, reason)` (exported by `audit`) opens its own short `withWorkspace` transaction, on the refusal pool below, with that actor, inserts one `audit_events` row (table_name `send_guard`, operation `insert`, row_id a fresh uuid, changed_columns `[reason]`, the actor's kind and id, no addresses, no subject) and commits before the guard returns. `main.ts` injects it bound to the pool, so `decisions` takes no pool. The row therefore survives whatever the caller does next: a route that rolls back or answers 409 or 422 from inside its transaction (#190 maps `recipient_not_contact` to 409), and the handler savepoint that rolls back on a stale rejection. No route needs a commit-on-refusal rule, and no caller's commit decides whether the row is kept.
- **Refusal pool (no pool deadlock).** Every caller of the guard already holds a connection from the main pool (a route's workspace transaction, the approval transaction, the part (b) worker's claim transaction). If the refusal write took a second connection from that same pool, enough concurrent refusals could leave every main-pool connection waiting for another one. So `main.ts` creates one small dedicated pool for refusal writes (at most 2 connections, a 2-second connect timeout, same database URL and role) and injects `recordRefusedSend` bound to it. A refusal-pool connection is held only for one insert and never waits on the main pool, so there is no wait cycle whatever the main pool size; a connect timeout is `unavailable` (still a refusal). Callers that hold a transaction open, including the delivery worker, may therefore call the guard inside it; the audit row is kept whether or not that transaction commits.
- **What is audited.** Only `recipient_not_contact` writes a row; `invalid_request` and `unavailable` leave no audit trace (the caller still gets the error and nothing is sent). `table_name` `send_guard` is not a real table, so the audit page's table filter lists it as a pseudo-table; that is intended.
- **Handler mapping.** In `sendMailHandler`: `recipient_not_contact` throws `StaleProposalError('recipient-unknown')` (the proposal is rejected, #169). `unavailable` and `invalid_request` throw a plain error: the proposal stays `pending`, the outbox row stays `awaiting`, and the approve route answers 503 `handler_failed` (#169), so a passing outage never rejects a proposal. The app role cannot update `to_emails` (no column grant), so `invalid_request` there means the row was changed outside the app; it stays pending for a person, and the 30-day expiry of part (b) closes it.
- **Routes.** None added. When a route calls this later: malformed input 400, stranger 409 or 422 `recipient_not_contact` (the route's choice), lookup failure 503.
- **Empty fields.** Empty or null lists are `invalid_request`; a contact with a null email never matches.

## Data model

None. No table, column or migration (the builder adds none, whatever the risk tier lists); `audit_events` already allows the app role to insert in its own workspace (ADR-0010). Retention follows the audit log; no address is stored.

## Access

- Read: the guard reads contact emails through the #172 lookup, scoped by the `records` RLS policy to `app.workspace_id`; it returns only the matching subset.
- Write: the only write is one `audit_events` insert per refusal, in its own committed transaction scoped to the caller's workspace (ADR-0010 policy: app role insert in its own workspace).
- Filter: `workspace_id = app.workspace_id` (RLS); no caller-supplied workspace.
- Volume: at most 5 addresses per call, one query.
- Access columns: none added; `audit_events` rows cannot be updated or deleted.

## Contracts

`packages/shared`: `VerifiedRecipients` (branded) and the guard input and error types. #172's error values are unchanged.

## Failure modes

Lookup error: `unavailable`, nothing stored or sent. Refusal write error (refusal-pool connect timeout or insert): refusal stands, `unavailable`. No workspace context: `unavailable`, no lookup. At approval, `unavailable` or `invalid_request` leaves the proposal pending (503); only `recipient_not_contact` rejects it. A caller rollback after a refusal keeps the audit row (separate transaction).

## Alternatives

- Keep the check inside each caller (as #172 does): rejected, each new path (agent, MCP, REST) could forget or weaken it.
- Check only in the delivery worker: rejected, strangers would still be proposed and shown to approvers; the worker also calls the guard, so both ends hold.
- Take the second connection from the main pool: rejected, a caller holding one main-pool connection while waiting for another can exhaust the pool under concurrent refusals.
- Write the audit row on the caller's client and require every route to commit on refusal: rejected, #190 already answers 409 from inside its transaction and the approval savepoint always rolls back, so the row would be lost on the two paths that exist.
- A new `refused_sends` table: rejected, `audit_events` already records who and when without a migration or ADR.

## ADR impact

Follows ADR-0005 (one admission path, external sends need a person), ADR-0004, ADR-0010 (append-only audit), ADR-0012 (outbox). No new ADR.

## Lead decisions

- The refusal audit row is written in its own committed transaction (architect's option (a)), not on the caller's client, so no route has to remember to commit. That transaction uses a dedicated 2-connection refusal pool created in `main.ts`, not the main pool, so a caller holding a transaction (the delivery worker, #248) cannot deadlock the pool.
- With no workspace set the guard answers `unavailable` (no lookup, nothing to audit against) rather than `recipient_not_contact`; either way nothing is sent.
- At approval only `recipient_not_contact` rejects the proposal; `unavailable` and `invalid_request` leave it pending (503) so an outage cannot reject it.
- `Depends on` names #172 only; the issue also lists #191 (agent tokens), but nothing here calls tokens and tokens will call the guard when built. Owner to confirm.
