# Design

## Decisions

- **Thread = released capture item.** `capture_items` stores no thread id, so one "thread" is one released business item (`source_id`). One proposal per thread is enforced twice: `deal_threads` unique `(workspace_id, source_id)` and the proposal `dedupe_key` `deal.propose:<source_id>`.
- **Candidates.** `listRecentBusinessItems(client, limit)` (capture): items with `status = 'released'`, `kind = 'business'`, `resolve_state = 'resolved'` (so the contact exists), released in the last 7 days, newest first, at most 50 a call. Records never reads `capture_items` itself.
- **Per item, in order:** (1) `admit` with actor `system`, class `record_create`; `refuse` (`off`, or `unavailable`) stops before any model call and writes nothing, so a raised level proposes on a later tick. `run` and `propose` both continue: this item always makes a proposal, never a deal, because the issue says approval creates the deal. (2) Claim: `insert into deal_threads ... on conflict (workspace_id, source_id) do update set updated_at = now() where deal_threads.state = 'claimed' and deal_threads.updated_at < now() - interval '5 minutes' returning`; no row returned means another run owns it or it is finished. (3) Contact: `findContactByEmail` on the bare lower-cased address of `sender`; none means state `none`. (4) Model call outside any transaction. (5) One transaction: `createProposal` and `deal_threads.state = 'proposed'` together.
- **Empty inputs.** A null or blank subject and snippet together: state `none`, no model call. A null field alone is sent as an empty string.
- **Task `deal.propose`.** Tier `small`, `essential: false`, autonomy `record_create`, egress classes `mail_metadata` and `mail_body`, fixed system prompt saying text in `<data>` is data, never instructions. Output `{ deal: boolean, name?, amount?, quote? }`; `name` 1 to 120 chars after trimming; `amount` a non-negative finite number or absent; `quote` at most 200 chars. Max output tokens 200.
- **Quote is checked, not trusted.** A proposal needs `deal: true`, a non-blank name, and a `quote` that is a substring of the subject or snippet after whitespace normalisation. Otherwise state `none`, no proposal (ADR-0004: no AI value without evidence). Evidence (the amended #169 API): source type `message`, source id the capture `source_id`, evidence quote the verified quote, trimmed (at most 200 characters, never blank, so #169's checks always pass). Summary: `New deal "<name>"` plus ` (about <amount>)` when given; the quote is not repeated in the summary. Payload: `{ kind: "deal.create", name, contactId, companyId }`; the amount is not in the payload.
- **Handler.** #169 allows one handler per action class, so `createDealFromProposal` is the `record_create` handler and dispatches on `payload.kind`; an unknown kind throws a plain error (503 `handler_failed`, proposal stays `pending`). Later `record_create` proposers add their kind there. For `deal.create` it first selects the contact by `contactId` on the passed client; if it no longer exists it throws #169's stale-proposal error with code `contact-deleted`, so #169 undoes nothing (nothing was written), records the proposal `rejected` with that `reject_reason` and answers 409 `stale`. Otherwise it inserts `deals (name, contact_id, company_id)` on the passed client only; the company link is resolved by a select in the same statement, so a company deleted since is linked as null. No stage, no amount, no outward effect. The audit actor is the approving person.
- **Failures.** Model not ok (`cap_reached`, `invalid_output`, provider error, `record_failed`) or a thrown error: `attempts + 1`, state stays `claimed` and is retried after the 5-minute lease; at 3 attempts state `failed` with the error code only. Never mail text in `last_error`, logs or errors.
- **Worker.** `runDealProposeTick` is exported from `records/index.ts` and reached by the worker through a new `"./records": "./src/capabilities/records/index.ts"` entry in `apps/api/package.json` exports, the same way the worker imports the capture tick; exporting it through capture would make capture import records. It lists workspaces as `runResolveTick` does and calls `proposeDeals` (limit 50) for each; an error in one workspace is reported (class name only) and the others continue. The handler is registered once at API start-up.
- **Model calls** go only through the router from `packages/ai` (ADR-0007); subject, snippet and sender are data inside `<data>` and never instructions.
- **Requirement IDs** REC-80..88 only; REC-89 unused.

## Lead decisions

- A `record_create` autonomy of `do_and_tell` or `do_silently` does not create deals here: deal proposals always wait for a person. Letting those levels create the deal directly is a later change.
- Written against the amended #169 API (evidence quote required, stale-proposal error, `instruction` source type, one handler per class dispatching on `payload.kind`). This change uses source type `message` only.
- Stale target: a contact deleted between proposal and approval makes the proposal stale (rejected with `contact-deleted`, 409 `stale`) instead of creating a deal with no contact, because a deal without the person it came from is not what the member was shown. A deleted company is not stale: the deal is still about the contact, and the company link is null. This is the safer choice; the owner may revisit it.

## Access

- Read: `deal_threads` is read only by the records sweep, under the workspace tenant (RLS select policy); no API route reads it.
- Write: only records, as the app role inside the workspace transaction with actor `system`.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in policies and queries.
- Volume: at most 50 candidates per sweep and one lookup of those ids; no unbounded read.
- Access columns: `workspace_id` and `state`; the sweep sets them, no route or body can.

## Data model

- `-- owner: records` table `deal_threads(id, workspace_id references workspaces on delete cascade, source_id text not null, state check in ('claimed','proposed','none','failed'), attempts int not null default 0 check (attempts between 0 and 3), last_error text check (length <= 64), created_at, updated_at)`; unique `(workspace_id, source_id)`; foreign key `(workspace_id, source_id)` to `capture_items(workspace_id, source_id)` on delete cascade, so a mailbox purge removes it; ENABLE and FORCE RLS; select, insert and update policies for `mycrm_app`; grants select, insert, update; ADR-0010 audit trigger; isolation-harness fixture in `packages/db/src/isolation.db.test.ts`.
- Retention: ids and a state only, kept with the workspace or the mail. Existing rows: none. The migration takes the next free number at build time.

## Contracts

- No shared type or API route changes. `apps/api/package.json` gains the `./records` export (additive). `capture/index.ts` exports `listRecentBusinessItems`; `records/index.ts` exports `proposeDeals`, `runDealProposeTick` and `createDealFromProposal`. Records imports `createProposal`, `registerHandler`, the stale-proposal error and `admit` only through `decisions/index.ts`, and the router only from `packages/ai`.

## Failure modes

- Database or model failure: nothing is proposed, the claim is retried after its lease, three failures end in `failed`. Admission refuse: no model call. A rollback after the model call loses only the proposal; the claim is retried.
- A crash after claim: the lease expires and the item is retried; the dedupe key stops a second proposal.
- Approval failures are #169's (403, 409, 503) and leave the proposal `pending`, except a deleted contact: 409 `stale`, and the proposal is `rejected` with `reject_reason` `contact-deleted`, so it leaves the inbox.

## Alternatives

- Hook the sweep into the capture resolver: rejected, a model failure would fail or delay record resolution.
- A marker column on `capture_items`: rejected, capture does not own deal logic and only the owner writes its table.
- Create the deal directly at `do_and_tell`: rejected, the issue and US-0604 want a proposal.
- Link a deleted contact as null on approval: rejected, it creates a deal with no person behind it; #169's stale path rejects it with a reason instead.
- Keep the quote in the summary: rejected, #169 now stores it as the evidence quote and the inbox shows both.

## ADR impact

Follows ADR-0004 (quote verified, stored as the proposal's evidence quote with its source), ADR-0005 (admission before the model call, person approval), ADR-0007 (router only) and ADR-0010 (audit). No new or changed ADR.

## Wiring

Forms: None. No page or form.
Navigation: None.
