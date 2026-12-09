# Design

- Routes: member or admin (viewer 403, no session 401). A non-uuid `:id` is 404 before any query; unknown deal or another workspace's deal 404; a deal with no contact or a contact with no email 409 `no_recipient`; invalid body 400; on the draft route a provider failure, cost cap, invalid output or database failure is 503; the propose route maps `proposeSendMail` errors: `scope_missing` 409, `recipient_not_contact` 409, `refused` 403, `invalid_request` 400, `unavailable` 503. Success: draft 200, proposal 201 `{ proposalId }`.
- Draft input (data, never instructions; the router wraps it as data, AIR-06): deal name, stage name, contact first name, up to 5 recent notes of the deal (newest first, each cut to 300 characters, with its date) and up to 5 style samples. A style sample is the subject and snippet (each cut to 200 characters) of mail the member sent: released `capture_items` whose sender is the member's own mailbox address, newest first. No email address and no other person's mail text goes to the model. A deal with no notes and a member with no sent mail still draft (empty lists), never fail.
- Output: `{ subject, body }`; subject 1 to 200 characters without line breaks, body 1 to 5000. Invalid output is a failure (503), never a partial draft. The model never chooses the recipient: code sets it to the deal contact's email.
- `proposeFollowUp(client, input, deps)`: `fromUserId` is the session user; `to` is the one contact email; evidence is `{ sourceType: "instruction", sourceId: <deal id>, quote: "Follow-up for deal <name>" }` cut to 500 characters. The member's submitted text is what is proposed, so a person's edit wins (ADR-0004); the server does not compare it with the draft. `proposeSendMail` and `sentStyle(userId)` (backed by `capture`) are injected through `BriefDeps`; `apps/api/src/main.ts` passes the real ones, so briefs imports neither `decisions` nor `connections`. The external-send level (default `suggest`), contact check and scope check stay in #172.
- Idempotency: each propose call stores one proposal; a repeated click makes another pending proposal that a person can reject (#172 has no dedupe key). The draft route has no side effect.
- Mail text in prompts and drafts is never logged; errors carry only codes.
- `getDealFollowUpContext(client, dealId)` runs under the workspace (RLS) and returns null when the deal is absent.

## Wiring

Forms: None. No page; a later UI calls the two routes. The proposal appears in the existing decision inbox.
Navigation: None.

## Access

- Read: members and admins read the deal, its contact email and notes through records under RLS; samples come from `capture_items` of the caller's own mailbox only.
- Write: only `decisions` writes the proposal, through `proposeSendMail`; this change writes no table.
- Filter: `workspace_id` via `app.workspace_id`; samples are also filtered by the member's own address.
- Volume: at most 5 notes and 5 samples per request; reads by primary key or `limit 5`.
- Access columns: None added.

## Failure modes

- Deal or style read fails: 503, nothing sent to the model. Router failure or invalid output: 503, nothing stored. `proposeSendMail` failure: its error mapped above, nothing stored. All fail closed.

## Alternatives

- Draft and propose in one call: rejected; the member must see and may edit the text before it becomes a proposal.

## ADR impact

Follows ADR-0004, ADR-0005 (external sends default to `suggest`), ADR-0007 (router only) and the mail-is-data rule. No new ADR; no new stored data.
