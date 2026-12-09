# Design: weekly playbook review

## Decisions a builder could get wrong

- **Input** (`runPlaybookReview(pool, { workspaceId, now })`): active facts (`retired_at is null`, #173) with `source = 'ai'`, an `evidence_id` and `recorded_at >= now - 7 days`, newest first, so a fact a person corrected or retired (the highest trust, US-0803) is never sent or cited, at most 50, each sent as `{ id, predicate, object }` (object cut to 200 chars; no names, addresses or contact ids), plus the current playbook sections from `readPlaybook` (#177). All of it is mail-derived or company text: it goes only as the task's data input (rule 6, AIR-06), never into the system prompt. No facts that week: no model call, review `done` with `proposed = 0`.
- **Output** `{ changes: [{ section, body, factIds }] }`, at most 3, one per section. Kept only when `section` is `audience|approach|stages`, `body` trimmed is 1-2000 chars with no control characters and differs from the current body, and `factIds` has 1-5 ids that were all in the input. Others are dropped and counted, never stored, never logged with text. A wholly invalid output is `invalid_output`.
- **Evidence (ADR-0004)**: the model's text is never the evidence. Server side, the proposal's `source_type`, `source_id` and `evidence_quote` are copied from the `field_values` row behind the first cited fact (`evidence_id`); a change whose cited fact has no usable row (or a source type `createProposal` does not accept) is dropped.
- **Admission (ADR-0005)**: `admit` for class `settings`, actor `system` (job) or the admin (run now; `admit` answers `run` for an admin whatever the level, so `not_admitted` applies to the job), in step 1 before the model call and again in step 3 on the write client. `refuse` (any reason; the default for agents is `off`): no model call (step 1) or no proposal (step 3), review `skipped` with code `not_admitted`. `run` or `propose`: store proposals. The review never writes the playbook itself, so even `run` only proposes (the issue: applies only on approval).
- **Run steps** (no connection is held during the model call, as #186 does):
  1. Transaction 1 (the standard workspace transaction with the actor): claim (below), `admit`, read the facts and the playbook (each section's version becomes `baseVersion`, `0` when none), commit. `refuse` or no facts: the same transaction sets `skipped` or `done` and no model call follows. No claimed row: nothing else runs.
  2. The router call, outside any transaction.
  3. Transaction 2: `admit` again, `createProposal` per kept change, then `update memory_reviews set status = 'done', proposed, finished_at where workspace_id, week_start, status = 'running' and attempts = <claimed attempts>`. Zero rows (the claim was reclaimed meanwhile): roll back, nothing stored.
  4. On any failure in step 2 or 3: transaction 2 rolls back, and a separate transaction 3 sets `failed` or `skipped` with the code and `finished_at` under the same `status = 'running' and attempts = <claimed>` guard. Because the claim committed in step 1, `attempts` stays counted even when the run fails. If transaction 3 itself fails, the stale `running` row is reclaimed after 10 minutes (job and run now).
- **Proposal** through `createProposal` in transaction 2: class `settings`, summary `Playbook <section>: <body>` (the proposed body, so the approver reads exactly what they approve in the inbox, #170; #169 returns `summary` and never the payload), payload `{ kind: "memory.playbook", section, body, baseVersion, factIds }`, dedupe key `memory.review:<weekStart>:<section>`. The dedupe key means a second run in the same week never adds a second proposal for a section, even if the first was rejected. The summary holds playbook text, so like the evidence quote it never goes into a log, error or report line.
- **Approval** (`applyPlaybookProposal(client, proposal)`, exported from memory `index.ts`): the `memory.playbook` branch of the one `settings` handler. This change registers no handler; the `settings` dispatcher owned by #186 (customisation) gets a `memory.playbook` case that calls this export through memory's `index.ts` (a task of this change, built after #186). It re-validates the payload as data (a malformed payload throws: `handler_failed`, proposal stays pending), reads the section with `readPlaybook` on the passed client and: if the current version differs from `baseVersion` (a person edited since) throws `StaleProposalError("playbook-changed")`, so the proposal is rejected and nothing is written (a person's edit wins, rule 3); else calls `savePlaybookSection(client, { section, body, expectedVersion: baseVersion, actorId: approver })` with the passed client (the signature assumed from #177 in the proposal), and its `version_conflict` is also stale. The save takes #177's advisory lock inside the approval's transaction, so the lock, the version insert and the proposal's `done` status commit or roll back together. It writes only through the passed client. The version is recorded with source `person` and the approver as actor (a person approved it; the proposal row keeps the AI origin and evidence), so #177's table and checks are unchanged.
- **Table** `memory_reviews(id uuid primary key default gen_random_uuid(), workspace_id, week_start date, status, attempts int, proposed int, code text, started_at, finished_at)`; unique `(workspace_id, week_start)` (UTC Monday); status check `running|done|skipped|failed`; `code` a short code, never text. The claim is one statement, `insert ... on conflict (workspace_id, week_start) do update set status = 'running', attempts = memory_reviews.attempts + 1, started_at = now(), finished_at = null, code = null where <mode condition> returning *`, with a mode chosen by the caller:
  - job: `memory_reviews.attempts < 3 and ((memory_reviews.status = 'failed' and memory_reviews.finished_at < now() - interval '1 hour') or (memory_reviews.status = 'running' and memory_reviews.started_at < now() - interval '10 minutes'))`. A `done` or `skipped` row, a fresh `running` row, a row that failed less than an hour ago or a row with 3 attempts is never claimed, so a tick that listed a workspace before another tick finished it gets no row and makes no model call, and a down provider costs at most one call an hour.
  - run now: `memory_reviews.status <> 'running' or memory_reviews.started_at < now() - interval '10 minutes'` (an admin may re-run a finished week; the dedupe keys stop duplicate proposals).
  - No row returned: not due or another run holds it; the job moves on, run now answers 409. The claim commits before the model call, so a concurrent run sees the `running` row at once instead of waiting on a lock.
- **Weekly job** `runPlaybookReviewTick` (runs every worker tick, cheap): calls `list_review_workspaces(week_start)` as `mycrm_app` with no tenant set, then runs the steps above for each id with actor `system`, each in its own try so one failure does not stop the rest. The listing is only a hint; the job-mode claim decides.
- **Workspace list** (`list_review_workspaces(week date) returns setof uuid`, in the same migration, `-- owner: memory`): `language sql stable security definer set search_path = ''`; returns at most 10 workspace ids, ordered by id, exactly for the rows the job-mode claim would take: no `memory_reviews` row for that week, or `attempts < 3` with a `failed` row finished over an hour ago or a `running` row started over 10 minutes ago. Nothing else (no names, no counts). `revoke execute ... from public`, `grant execute ... to mycrm_app`, the same pattern as capture's held-workspace list in migration 0022.
- **Run now**: `POST /playbook/review`, admin only, no body. Workspace from the session only. 200 `{ status, proposed }`; 401 no session; 403 non-admin; 409 `already_running` when another run holds the claim; 503 `unavailable` for a database or provider failure. No 400 (no input).
- **Failures** (fail closed, rule 7): router `cap_reached` or `budget_unavailable`: no proposals, review `skipped` with the router code. `provider_error`, `record_failed`, `invalid_output` and database errors: review `failed` with that code, so the job retries, at most once an hour and 3 attempts in the week. Proposals and `done` are written in one transaction, so a crash leaves no half-run.
- **Privacy**: no mail or playbook text in logs, errors, the review row or the egress log (AIR-42); the report line is `review workspace=<id> status=<s> code=<c>`.
- **Audit (ADR-0010)**: `audit_row_change('id', 'workspace_id')` on `memory_reviews`, so each week's row has its own row id; the actor is `system` for the job and the admin for run now.

## Wiring

Forms: None. API only; "run now" is `POST /playbook/review`, called by tools or a later page.
Navigation: None.

## Access

- Read: members and admins read their workspace's `memory_reviews` rows under the select policy; no route returns them in this change.
- Write: the `system` actor (job) or an admin (run now) inserts and updates as `mycrm_app` under the workspace policy; proposals follow #169, playbook versions follow #177.
- Filter: every query filters `workspace_id` (RLS) and `week_start`.
- Volume: one row per workspace per week; the fact read is capped at 50; the job lists at most 10 workspaces per tick.
- Access columns: `id`, `workspace_id` and `week_start` are insert-only; the app role may update `status`, `attempts`, `proposed`, `code`, `started_at`, `finished_at` only; no body sets any of them.

## Data model

`memory_reviews` preceded by `-- owner: memory`; `id uuid primary key`; `workspace_id not null references workspaces(id) on delete cascade`; unique `(workspace_id, week_start)`; ENABLE and FORCE RLS with the `app.workspace_id` policy for select, insert and update; grants `select, insert, update (status, attempts, proposed, code, started_at, finished_at)`, no delete; audit trigger; isolation-harness fixture. Function `list_review_workspaces(week date)` as in Decisions: security definer, empty search path, execute revoked from public and granted to `mycrm_app` only; it returns ids only. Retention: kept for the life of the workspace; no content is stored. Existing rows: none.

## Contracts

Exports from memory `index.ts`: `runPlaybookReview`, `runPlaybookReviewTick`, `playbookReviewRoutes`, `applyPlaybookProposal`. Proposal payload `{ kind: "memory.playbook", section, body, baseVersion, factIds }`, read only by the handler (#169 never returns payload); the summary carries the body for the approver. `createProposal`, `StaleProposalError` and `admit` come only through `decisions/index.ts`; the router only from `packages/ai`. The `settings` dispatcher in customisation (#186) imports `applyPlaybookProposal` only through memory's `index.ts`. From #177 through memory's own modules: `readPlaybook` and `savePlaybookSection` with the signature and transaction rule stated in the proposal. SQL: `list_review_workspaces(week date) returns setof uuid`. No shared type change; no device API or extension impact.

## Failure modes

- Provider down, budget closed or call record failing: no proposals, review `failed` or `skipped` with a code, written in its own transaction after the claim committed, so `attempts` counts every paid try.
- Admission refuses or is unreadable: no model call (or no proposal in step 3), review `skipped`.
- Database failure while storing proposals: transaction 2 rolls back, transaction 3 records `failed`.
- Crash between steps: the committed `running` row is reclaimed after 10 minutes by the job or run now, within the 3 attempts.
- Approval: a stale or malformed payload leaves the playbook unchanged; a failing save leaves the proposal pending. Before #186's dispatcher has the `memory.playbook` case, approval answers `handler_failed` (or `no_handler`) and the proposal stays pending.
- No tenant set: RLS shows no rows and rejects inserts.

## Alternatives

- No `memory_reviews` table, using proposal dedupe keys as the "already ran" marker: a week with no changes would re-call the model every tick. Rejected.
- Claim, model call and writes in one transaction: holds a connection during the call, blocks run now on the row lock, and a rollback loses `attempts`. Rejected.
- Apply changes directly when the class level is `do_silently`: contradicts the issue (applies only on approval). Rejected.
- Take the quote from the model: model text would be the evidence. Rejected; the quote is copied from the stored evidence row.
- Register a second `settings` handler from memory: #169 throws on start-up. Rejected; see Lead decisions.

## ADR impact

Follows ADR-0004 (evidence copied from the stored row), ADR-0005 (admission, class `settings`, approval by a person), ADR-0006 (append-only versions, applied only after a person approved the visible body), ADR-0007 (router only) and ADR-0010 (audit). No new or changed ADR.

## Lead decisions

- **Owner of the `settings` handler** (architect round 2, finding 3): #186 (us-1001-describe-field, PR #242) already states it owns the `settings` dispatcher in customisation, and #169 allows one handler per class. So this change registers no handler. It exports the `memory.playbook` branch, and adds that case to #186's dispatcher (calling memory through its `index.ts`). That follows the shared rule that "a later `settings` proposer adds its kind". This change therefore depends on #186. A kind-keyed registry in decisions would be cleaner, but it changes #169's interface. Flagged for the owner as a possible later change to #169.
- The approved version is stored with source `person`; the AI origin lives on the proposal.
- Architect round 1, finding 3: this change states the `savePlaybookSection` signature it assumes from #177 (in the proposal) instead of changing #177's spec from this PR; #177's builder exports that shape (it matches #177's PUT route: client, section, body, expected version, actor; `version_conflict` on a stale version). #177's PUT opens its own transaction; the save itself must not, which MEM-53's rollback case checks. Flagged for the owner only if #177 lands with a different shape.
- The summary carries the proposed body (architect round 2, finding 2) instead of asking #169 for a detail field, so #169 and #170 do not change.
- The review reads only active AI facts. A fact a person corrected or retired (US-0803, highest trust) is never sent to the model or cited as evidence, so a playbook change never rests on a fact a person overruled. Person facts are not sent either (they have no evidence row to copy, ADR-0004).
- The class is `settings` (the issue); this change does not touch the `internal_write` handler that #174 owns.
- Failed rows wait an hour before the job retries them, and each week's row has its own `id` for the audit log (architect round 2 builder notes).
