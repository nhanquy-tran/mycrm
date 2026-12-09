# Design

- **Only `entitlements(parsePlan(plan))` from `apps/api/src/capabilities/plans/index.ts` decides.** No plan name is compared anywhere else. This change adds `getWorkspacePlanWith(client)`, which takes the caller's workspace-scoped PoolClient (no second transaction), exported from `plans/index.ts`; #289 does not provide it. `getWorkspacePlan` calls it, so the plan goes through `parsePlan` in one place (PLN-33). The weekly tick (`memory/review.ts`, inside the claim transaction) and the audit export route both use it, never raw SQL on `workspaces`. Any read failure refuses (fail closed).
- **Review, run now:** the route checks the plan after the admin role check and before `runPlaybookReview`, so a Free workspace creates no review row. Free: 403 `{"error":"plan_limit"}`. Plan read failure: 503 `unavailable`.
- **Review, job:** `runPlaybookReview` checks the plan by default; the option `skipPlanCheck` turns it off and only tests set it, so a future caller cannot skip the gate by omission. After claimReview and before admit, a Free workspace ends `skipped` with code `plan_limit` and no model call. The skipped row is deliberate: `list_review_workspaces` returns only workspaces with no row this week, at most 10, so unclaimed Free workspaces would fill the list and starve paying ones. Upgrading mid-week does not re-run the job that week; an admin can run it now. If the plan read throws, the transaction rolls back with the claim; the tick reports it, moves on, and retries next tick.
- **Export route** lives in `apps/api/src/capabilities/audit/export.ts` (`streamAuditCsv`, `csvCell`), mounted by the audit routes as `GET /audit/export`. Check order: 401 (no session), 403 (not admin), 503 (plan unreadable), 403 `plan_limit`, 400 `invalid_request` (params), then the export. Plan before params so a refused plan learns nothing about parameters.
- **Range:** `from` and `to` are both required ISO dates or timestamps (same parser as `GET /audit`); window is `from <= time < to`; `to` must be after `from` and at most 31 × 24 h later. Anything else is 400 before any query. `to` may be in the future; the export's own `audit_export` row (inserted before the first batch) can then appear in its own output, which is intended: it shows the export in the file it produced. The PLN-30 test uses a `to` before the export starts, so its 2500 do not count that row.
- **Columns, fixed:** `time` (UTC, microseconds), `actor_kind`, `actor_id`, `action` (insert, update or delete), `record_type` (table), `record_id`. The SQL selects only those columns: not `changed_columns`, not user names or emails, never row values. Every cell goes through `csvCell`: quote when it holds a comma, quote, CR or LF (double the quotes), and prefix `'` when it starts with `=`, `+`, `-` or `@`. Header row first; CRLF line ends; `content-type: text/csv; charset=utf-8`; `content-disposition: attachment; filename="audit-<from>-<to>.csv"` (dates only); `cache-control: no-store`.
- **Read seam:** AuditStore (in `audit/index.ts`) gains `exportBatch(workspaceId, { from, to, after?, limit })`: the six columns only, ascending, `from <= time < to`, where `after` is `{ occurredAt: string; id: string }` with `occurredAt` in microsecond text; the default store implements it with `withWorkspace` and `(occurred_at, id) > ($after_t::timestamptz, $after_id::bigint)`. `streamAuditCsv(deps, input)` takes the store, the clock-free range and a writer, so `export.test.ts` runs against a fake that follows this contract. The tick's failure report keeps to the `code` field only.
- **Streaming:** ascending keyset batches of 1000 on `(occurred_at, id)`, each its own short workspace-scoped call (no long transaction); the next batch starts after the last row's key, so rows inserted during the export cannot duplicate or reorder earlier ones. Stop fetching when the client disconnects.
- **Failure:** the first batch is read before headers are sent; if it fails the answer is 503 `unavailable`. A later batch failing aborts the response (the body errors, no clean end) so a truncated file is never mistaken for a complete one; no error text goes in the body.
- **The export is recorded:** before the first batch, one `audit_events` row is inserted as the admin (`operation` `insert`, table `audit_export`, a fresh uuid as row id, `changed_columns` empty), as the refused-send event does for `send_guard`. If that insert fails the answer is 503 and nothing is streamed.
- Wiring: Forms: None. Navigation: None (API only).

## Data model
The export belongs to the `audit` capability, which owns `audit_events`, so PLN-27..32 live in `specs/audit/spec.md`.
None. No table, column, migration or grant changes; the export inserts into the existing `audit_events` (owner `audit`, forced RLS, append-only) and the review writes the existing `memory_reviews` row. Retention of `audit_export` events follows the audit log's.

## Contracts
`GET /audit/export` is new; `POST /playbook/review` gains a 403 `plan_limit` answer. Nothing in `packages/shared` changes and no installed extension calls either route.

## Access
- Read: admins of the workspace on Team; rows come through the workspace-scoped session, so forced `audit_events` RLS limits them to the session's workspace (WSP-84).
- Write: one `audit_events` insert per export, as the session's admin; no other table is written.
- Filter: the workspace comes from the session only; no parameter names a workspace.
- Volume: 31 days can pass 1000 rows; reads are 1000-row keyset batches, nothing aggregates in memory, and the response is never buffered whole.
- Access columns: none added; `workspaces.plan` is writable only by the operator command (PLN-07).

## Failure modes
Plan read, event insert and each batch read fail closed as above; no SQL, row or mail text in any error or log line.

## Alternatives
Returning the range as one JSON page was not chosen (31 days can be large). A plan check inside admission was not chosen: these are routes, not actions.

## ADR impact
Follows ADR-0010 (audit log) and ADR-0005 (role check). No new or changed ADR; the export stores nothing but one audit row and its columns carry no field values.

## Known limits
- Keyset batches compare `occurred_at` as microsecond text (as `GET /audit` does with MICRO_ISO), never a JS Date, so same-timestamp rows neither repeat nor skip.
- `occurred_at` is the transaction start time, so the export is a snapshot as of its batch reads; a long transaction that commits late can land behind the cursor and be missed.
- Each Free `skipped` row fires one audit event per Free workspace per week; accepted. If 10 workspaces keep failing the plan read, `list_review_workspaces` (order by id, limit 10) returns the same ones every tick; known limit.
