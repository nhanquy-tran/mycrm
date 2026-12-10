# Design

## Decisions
- **Source key.** Evidence and proposals with `source_type = 'message'` store one of two keys in `source_id`: the pipelines (`capture/reader.ts`, `entity-resolution/captured.ts`, `records/deal-propose.ts`, `records/stage-propose.ts`, `memory/extract.ts`) store `capture_items.source_id` (`account_email:messageid`), and the agent surface (`capture/source.ts`) stores `capture_items.id::text`. The id query returns both for every matched item and the removers match `source_id = any(keys)` over that combined list. A purge selects the keys of every item of the account (`starts_with(source_id, account_email || ':')`, any status) before it deletes held rows; an exclusion selects the ids of items whose sender matches. Matching reuses the `ADDRESS` and `DOMAIN` SQL expressions of `apps/api/src/capabilities/capture/search.ts` (address taken from `Name <addr>` or the bare sender, trimmed, lower-cased), which that file exports as one shared fragment over `capture_items i`, used by both mail search and the exclusion: an address rule matches when `lower(trim(value))` equals the address; a domain rule when the domain equals the value or ends with `.` plus the value; a label rule matches nothing.
- **No capability cycle.** capture cannot import evidence or decisions (both import capture). The removers are injected as `QuoteRemovers` (`{ evidence, decisions }`) into `purgeMailboxData` and `pgExclusionStore` as a required parameter (no optional form, so a caller that forgets them fails typecheck instead of skipping the removal). The composition files bind them: `apps/api/src/main.ts` passes a purge with the removers bound into `deps.purgeMailboxData`, and `apps/api/src/app.ts`, where the default exclusion store is built for `POST /capture/exclusions`, builds it with the removers from the evidence and decisions exports. Both files are append-only: the change adds lines and touches only the one deps entry and the one store construction. `deps.purgeMailboxData` stays optional in the connections deps type (existing behaviour).
- **Same transaction, fail closed.** Removers run on the caller's client before the purge deletes or the exclusion insert; any error propagates, the caller's transaction rolls back and nothing is removed or excluded. Never log mail text: the error path logs no quote and no mail field.
- **Guarded, idempotent writes.** `update ... set quote = null, quote_removed_at = now() where source_type = 'message' and source_id = any($1) and quote is not null`, `$1` holding both keys of each item; a second run changes 0 rows. A pending proposal is rejected with `where status = 'pending'`. An empty id list runs no query.
- **Writing the columns.** `mycrm_app` has no update grant on `field_values`, `review_items` or the quote of `proposals`. Two `security definer` functions (`evidence_remove_quotes`, `decisions_remove_proposal_quotes`; `set search_path = ''`; workspace taken from `app.workspace_id`, none set = 0 rows) do the update, the same pattern as `redact_decided_send_proposals` in `packages/db/migrations/0044_outbound_mail_delivery.sql:50`. Each first raises SQLSTATE 42501 unless `rolsuper or rolbypassrls` holds for `current_user` in `pg_catalog.pg_roles`; without that check forced RLS would make the update change 0 rows silently and the purge or exclusion would commit with the text left. The migration runs `revoke execute ... from public` before `grant execute ... to mycrm_app` for both. Guard triggers on `field_values` and `review_items` allow an update only when it sets `quote` to null and `quote_removed_at` and changes nothing else. The `proposals_guard_transition` replacement (copy of the version in 0044) adds, for `current_user <> 'mycrm_app'` only: `evidence_quote` to null with `quote_removed_at`, and pending to rejected with `decided_by` null, `decided_at` set and `reject_reason = 'source-removed'`. The code uses a hyphen because the `reject_reason` check in `0034_proposals.sql` allows only `^[a-z0-9]+(-[a-z0-9]+)*$`; the migration leaves that check unchanged.
- **Reads.** These are all the non-test readers of the three quote columns (grep of `apps/api/src`); each returns or shows a removed quote as null and never as text or an empty string:
  - `field_values.quote`: `apps/api/src/capabilities/evidence/field-evidence.ts` (`listFieldEvidence`, adds `quoteRemoved`); `evidence/store.ts`, whose evidence-view and row types become `quote: string | null` and whose shared columns and view mapper feed the value list, the value lookup, the current-value lookup and the insert return; the view mapper in `evidence/routes.ts` that answers `GET /evidence/value` and `GET /evidence/values` (adds `quoteRemoved`); the value history query in `evidence/routes.ts` (its `?? ""` becomes null), `memory/facts-read.ts` (fact quote, already nullable), and `memory/review.ts`, which copies the evidence quote into a playbook proposal: it skips a change whose evidence quote is null and proposes nothing from it.
  - `review_items.quote`: `evidence/store.ts` (`listReviewItems` view).
  - `proposals.evidence_quote`: `decisions/proposal-list.ts` (`listProposals`).
  - `memory/facts-write.ts` dedupes through the value lookup on record, field, `source_id` and value only, not the quote, so a removed quote changes no dedupe.
  - Web readers (`apps/web/src/api.ts`, the popover, the value history panel, the inbox) are issue #323.
  No prompt builder reads these columns (the extract, fill and propose tasks read `capture_items`, not stored quotes). Only quotes are removed; a pending `memory.facts` proposal is rejected but its payload stays until #314.
- **Known gap.** Evidence written for a mail after its removal (an extraction in flight) is not blocked here; an exclusion already stops new capture.

## HTTP answers
`POST /capture/exclusions`: unchanged 400 and 409; a failed removal is 503 and the rule is not stored. The disconnect route keeps its existing 503 when the purge fails. No new route.

## Data model
No new table. `quote_removed_at timestamptz` (null by default) on `field_values` (owner: evidence), `review_items` (owner: evidence) and `proposals` (owner: decisions). The quote columns drop NOT NULL; the blank check becomes `quote is null or length(btrim(quote)) > 0`; a new check requires `quote_removed_at is not null` when the quote is null. RLS, force RLS and audit triggers already exist (the audit trigger logs ids only, no quote). No new grant on the columns; the two functions are the only path. Retention: removed text is gone for good, `quote_removed_at` stays. Existing rows keep their quotes. The isolation harness gets a fixture row with a removed quote per table.

## Contracts
In `packages/shared/src/index.ts` the field-evidence view and the AI history entry get `quote: string | null` (the field-evidence view also gains `quoteRemoved`); the review-item view's quote and `ProposalView.evidenceQuote` become `string | null`. The field stays present. Web handling is #323, released together with this change; before it ships nothing leaks (a removed quote is null, so the web shows no text, or the inbox shows its existing error state).

## Failure modes
Remover or database failure, including a function owner that does not bypass RLS (42501): the caller's transaction rolls back and the route answers 503; quotes and mail stay (nothing exposed, nothing half removed). No tenant set: the functions touch 0 rows. Mail without evidence: 0 rows, no error.

## Alternatives
Replace the quote with a placeholder string: rejected by the owner (text must be deleted). A trigger on `capture_items` delete: rejected because an exclusion deletes nothing and the quotes live in two other capabilities' tables.

## ADR impact
Follows ADR-0004 and ADR-0005 (no new action; the removal runs inside the existing purge and exclusion actions). **ADR-0004 amendment:** a value still carries its evidence (source, model, task, time, confidence), but the quote (and only the quote) may be deleted when its source mail is purged or excluded; the database then accepts a null quote only together with `quote_removed_at`. A person's edit still wins. NOTES.md holds the text to add (builds cannot edit `docs/`).

## Wiring
Server paths: `apps/api/src/main.ts` wires `deps.purgeMailboxData` as `purgeMailboxData` with the removers bound. The connection store already runs it on the same client and transaction as the connection-row change, on both paths: disconnect (`DELETE /connections/google`, store.remove) and reconnect with a different account (the callback in `apps/api/src/capabilities/connections/routes.ts`, store.upsert with `deps.purgeMailboxData`, which purges the old account). The exclusion route (built in `apps/api/src/app.ts` with the removers) calls `addExclusion`, whose removers run in the rule insert's transaction. A remover error rolls back the connection-row change or the rule insert.

Forms: the sender exclusion form already calls `POST /capture/exclusions`; it shows its existing error on 503.

Navigation: None.

## Access
Read: any member reads these rows through the existing select policies.

Write: only the two definer functions, reached from the purge and exclusion routes (admin, as today).

Filter: RLS by `workspace_id`; the functions also filter on `app.workspace_id`.

Volume: a mailbox can pass 1000 items, so ids come from one query and each table is updated by one set-based statement (`source_id = any(ids)`), no per-row loop.

Access columns: `quote_removed_at` is set only by the functions.
