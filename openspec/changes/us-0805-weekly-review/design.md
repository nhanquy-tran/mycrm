# Design: weekly playbook review

## Decisions a builder could get wrong

- **Input** (`runPlaybookReview(pool, { workspaceId, now })`): active facts (`retired_at is null`, #173) with `source = 'ai'`, an `evidence_id` and `recorded_at >= now - 7 days`, newest first, so a fact a person corrected or retired (the highest trust, US-0803) is never sent or cited, at most 50, each sent as `{ id, predicate, object }` (object cut to 200 chars; no names, addresses or contact ids), plus the current playbook sections from `readPlaybook` (#177). All of it is mail-derived or company text: it goes only as the task's data input (rule 6, AIR-06), never into the system prompt. No facts that week: no model call, review `done` with `proposed = 0`.
- **Output** `{ changes: [{ section, body, factIds }] }`, at most 3, one per section. Kept only when `section` is `audience|approach|stages`, `body` trimmed is 1-2000 chars with no control characters and differs from the current body, and `factIds` has 1-5 ids that were all in the input. Others are dropped and counted, never stored, never logged with text. A wholly invalid output is `invalid_output`.
- **Evidence (ADR-0004)**: the model's text is never the evidence. Server side, the proposal's `source_type`, `source_id` and `evidence_quote` are copied from the `field_values` row behind the first cited fact (`evidence_id`); a change whose cited fact has no usable row (or a source type `createProposal` does not accept) is dropped.
- **Admission (ADR-0005)**: one `admit` for class `settings`, actor `system`, before the model call. `refuse` (any reason; the default for agents is `off`): no model call, review `skipped` with code `not_admitted`. `run` or `propose`: store proposals. The review never writes the playbook itself, so even `run` only proposes (the issue: applies only on approval).
- **Proposal** through `createProposal` on the caller's transaction: class `settings`, summary `Playbook <section>: update from this week's facts` (no mail text), payload `{ kind: "memory.playbook", section, body, baseVersion, factIds }` (`baseVersion` = current version of the section, `0` when none), dedupe key `memory.review:<weekStart>:<section>`. The dedupe key means a second run in the same week never adds a second proposal for a section, even if the first was rejected.
- **Handler**: `registerPlaybookHandler` registers the one `settings` handler with #169's registry (a second registration throws, #169). It dispatches on `payload.kind`; any other kind or a malformed payload throws (`handler_failed`, proposal stays pending). For `memory.playbook` it re-validates the payload as data, reads the section with `readPlaybook` on the passed client and: if the current version differs from `baseVersion` (a person edited since) throws `StaleProposalError("playbook-changed")`, so the proposal is rejected and nothing is written (a person's edit wins, rule 3); else calls `savePlaybookSection(client, { section, body, expectedVersion: baseVersion, actorId: approver })` with the passed client (the signature assumed from #177 in the proposal), and its `version_conflict` is also stale. The save takes #177's advisory lock inside the approval's transaction, so the lock, the version insert and the proposal's `done` status commit or roll back together. The handler writes only through the passed client. The version is recorded with source `person` and the approver as actor (a person approved it; the proposal row keeps the AI origin and evidence), so #177's table and checks are unchanged.
- **Table** `memory_reviews(workspace_id, week_start date, status, attempts int, proposed int, code text, started_at, finished_at)`; primary key `(workspace_id, week_start)` (UTC Monday); status check `running|done|skipped|failed`; `code` a short code, never text. The claim is one statement, `insert ... on conflict (workspace_id, week_start) do update set status = 'running', attempts = memory_reviews.attempts + 1, started_at = now() where <mode condition> returning *`, with a mode chosen by the caller:
  - job: `memory_reviews.attempts < 3 and (memory_reviews.status = 'failed' or (memory_reviews.status = 'running' and memory_reviews.started_at < now() - interval '10 minutes'))`. A `done` or `skipped` row, a fresh `running` row or a row with 3 attempts is never claimed, so a tick that listed a workspace before another tick finished it gets no row and makes no model call.
  - run now: `memory_reviews.status <> 'running' or memory_reviews.started_at < now() - interval '10 minutes'` (an admin may re-run a finished week; the dedupe keys stop duplicate proposals).
  - No row returned: not due or another run holds it; the job moves on, run now answers 409.
- **Weekly job** `runPlaybookReviewTick` (runs every worker tick, cheap): calls `list_review_workspaces(week_start)` as `mycrm_app` with no tenant set, then claims and reviews each id inside the standard workspace transaction for that workspace (actor `system`), each in its own try so one failure does not stop the rest. The listing is only a hint; the job-mode claim decides.
- **Workspace list** (`list_review_workspaces(week date) returns setof uuid`, in the same migration, `-- owner: memory`): `language sql stable security definer set search_path = ''`; returns at most 10 workspace ids, ordered by id, for workspaces with no `memory_reviews` row for that week or a `failed` row with `attempts < 3`, and nothing else (no names, no counts). `revoke execute ... from public`, `grant execute ... to mycrm_app`, the same pattern as capture's held-workspace list in migration 0022.
- **Run now**: `POST /playbook/review`, admin only, no body. Workspace from the session only. 200 `{ status, proposed }`; 401 no session; 403 non-admin; 409 `already_running` when another run holds the claim; 503 `unavailable` for a database or provider failure. No 400 (no input).
- **Failures** (fail closed, rule 7): router `cap_reached` or `budget_unavailable`: no proposals, review `skipped` with the router code. `provider_error`, `record_failed`, `invalid_output` and database errors: review `failed` with that code, so the job retries up to 3 times in the week. Proposals and the `done` status are written in one transaction, so a crash leaves no half-run. If recording `failed` itself fails, the stale `running` row frees after 10 minutes.
- **Privacy**: no mail or playbook text in logs, errors, the review row or the egress log (AIR-42); the report line is `review workspace=<id> status=<s> code=<c>`.
- **Audit (ADR-0010)**: audit trigger on `memory_reviews` keyed on `workspace_id` (the table has no `id`); the actor is `system` for the job and the admin for run now.

## Wiring

Forms: None. API only; "run now" is `POST /playbook/review`, called by tools or a later page.
Navigation: None.

## Access

- Read: members and admins read their workspace's `memory_reviews` rows under the select policy; no route returns them in this change.
- Write: the `system` actor (job) or an admin (run now) inserts and updates as `mycrm_app` under the workspace policy; proposals follow #169, playbook versions follow #177.
- Filter: every query filters `workspace_id` (RLS) and `week_start`.
- Volume: one row per workspace per week; the fact read is capped at 50; the job lists at most 10 workspaces per tick.
- Access columns: `workspace_id` and `week_start` are insert-only; the app role may update `status`, `attempts`, `proposed`, `code`, `started_at`, `finished_at` only; no body sets any of them.

## Data model

`memory_reviews` preceded by `-- owner: memory`; `workspace_id not null references workspaces(id) on delete cascade`; ENABLE and FORCE RLS with the `app.workspace_id` policy for select, insert and update; grants `select, insert, update (status, attempts, proposed, code, started_at, finished_at)`, no delete; audit trigger; isolation-harness fixture. Function `list_review_workspaces(week date)` as in Decisions: security definer, empty search path, execute revoked from public and granted to `mycrm_app` only; it returns ids only. Retention: kept for the life of the workspace; no content is stored. Existing rows: none.

## Contracts

Exports from memory `index.ts`: `runPlaybookReview`, `runPlaybookReviewTick`, `playbookReviewRoutes`, `registerPlaybookHandler`. Proposal payload `{ kind: "memory.playbook", section, body, baseVersion, factIds }`, read only by the handler (#169 never returns payload). `createProposal`, `registerHandler`, `StaleProposalError` and `admit` come only through `decisions/index.ts`; the router only from `packages/ai`. From #177 through memory's own modules: `readPlaybook` and `savePlaybookSection` with the signature and transaction rule stated in the proposal. SQL: `list_review_workspaces(week date) returns setof uuid`. No shared type change; no device API or extension impact.

## Failure modes

- Provider down, budget closed or call record failing: no proposals, review `failed` or `skipped` with a code.
- Admission refuses or is unreadable: no model call, review `skipped`.
- Database failure while storing proposals: the transaction rolls back, review `failed`.
- Handler: a stale or malformed payload leaves the playbook unchanged; a failing save leaves the proposal pending.
- No tenant set: RLS shows no rows and rejects inserts.

## Alternatives

- No `memory_reviews` table, using proposal dedupe keys as the "already ran" marker: a week with no changes would re-call the model every tick. Rejected.
- Apply changes directly when the class level is `do_silently`: contradicts the issue (applies only on approval). Rejected.
- Take the quote from the model: model text would be the evidence. Rejected; the quote is copied from the stored evidence row.

## ADR impact

Follows ADR-0004 (evidence copied from the stored row), ADR-0005 (admission, class `settings`, approval by a person), ADR-0006 (append-only versions, applied on approval), ADR-0007 (router only) and ADR-0010 (audit). No new or changed ADR.

## Lead decisions

- This change registers the `settings` handler; a later `settings` proposer adds its kind to the dispatch instead of registering again.
- The approved version is stored with source `person`; the AI origin lives on the proposal.
- Architect round 1, finding 3: this change states the `savePlaybookSection` signature it assumes from #177 (in the proposal) instead of changing #177's spec from this PR; #177's builder exports that shape (it matches #177's PUT route: client, section, body, expected version, actor; `version_conflict` on a stale version). Flagged for the owner only if #177 lands with a different shape.
- The review reads only active AI facts. A fact a person corrected or retired (US-0803, highest trust) is never sent to the model or cited as evidence, so a playbook change never rests on a fact a person overruled. Person facts are not sent either (they have no evidence row to copy, ADR-0004).
- The class is `settings` (the issue), so this change owns the `settings` handler; it does not touch the `internal_write` handler that #174 owns.
