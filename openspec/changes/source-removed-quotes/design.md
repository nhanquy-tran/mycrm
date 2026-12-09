# Design

## Decisions
- **Source key.** Evidence and proposals with `source_type = 'message'` store `capture_items.id::text` in `source_id`. A purge selects the ids of every item of the account (`starts_with(source_id, account_email || ':')`, any status) before it deletes held rows; an exclusion selects the ids of items whose sender matches (address: lower-cased equality; domain: equal or a subdomain, the same rule as `searchReleasedMail`; label: none).
- **No capability cycle.** capture cannot import evidence or decisions (both import capture). The removers are injected as `QuoteRemovers` (`{ evidence, decisions }`) into `purgeMailboxData` and `pgExclusionStore`, wired in `apps/api/src/main.ts` like `deps.purgeMailboxData`. Without removers the functions behave as today.
- **Same transaction, fail closed.** Removers run on the caller's client before the purge deletes or the exclusion insert; any error propagates, the caller's transaction rolls back and nothing is removed or excluded. Never log mail text: the error path logs no quote and no mail field.
- **Guarded, idempotent writes.** `update ... set quote = null, quote_removed_at = now() where source_type = 'message' and source_id = any($1) and quote is not null`; a second run changes 0 rows. A pending proposal is rejected with `where status = 'pending'`. An empty id list runs no query.
- **Writing the columns.** `mycrm_app` has no update grant on `field_values`, `review_items` or the quote of `proposals`. Two `security definer` functions (`evidence_remove_quotes`, `decisions_remove_proposal_quotes`; `set search_path = ''`; execute granted to `mycrm_app`; workspace taken from `app.workspace_id`, none set = 0 rows) do the update, the same pattern as `redact_decided_send_proposals`. Guard triggers on `field_values` and `review_items` allow an update only when it sets `quote` to null and `quote_removed_at` and changes nothing else. The `proposals_guard_transition` replacement (copy of the version in 0044) adds, for `current_user <> 'mycrm_app'` only: `evidence_quote` to null with `quote_removed_at`, and pending to rejected with `decided_by` null, `decided_at` set and `reject_reason = 'source_removed'`.
- **Reads.** `listFieldEvidence` returns `quote: string | null` and `quoteRemoved: boolean`; `listProposals` returns `evidenceQuote: string | null`. The popover and inbox show "Source removed" and no text. Other readers of the quote columns treat a null quote as no text.
- **Known gap.** Evidence written for a mail after its removal (an extraction in flight) is not blocked here; an exclusion already stops new capture.

## HTTP answers
`POST /capture/exclusions`: unchanged 400 and 409; a failed removal is 503 and the rule is not stored. The disconnect route keeps its existing 503 when the purge fails. No new route.

## Data model
No new table. `quote_removed_at timestamptz` (null by default) on `field_values` (owner: evidence), `review_items` (owner: evidence) and `proposals` (owner: decisions). The quote columns drop NOT NULL; the blank check becomes `quote is null or length(btrim(quote)) > 0`; a new check requires `quote_removed_at is not null` when the quote is null. RLS, force RLS and audit triggers already exist (the audit trigger logs ids only, no quote). No new grant on the columns; the two functions are the only path. Retention: removed text is gone for good, `quote_removed_at` stays. Existing rows keep their quotes. The isolation harness gets a fixture row with a removed quote per table.

## Contracts
`FieldEvidence.quote` and `ProposalView.evidenceQuote` become `string | null`; `FieldEvidence` gains `quoteRemoved`. API and web deploy together; the field stays present.

## Failure modes
Remover or database failure: the caller's transaction rolls back and the route answers 503; quotes and mail stay (nothing exposed, nothing half removed). No tenant set: the functions touch 0 rows. Mail without evidence: 0 rows, no error.

## Alternatives
Replace the quote with a placeholder string: rejected by the owner (text must be deleted). A trigger on `capture_items` delete: rejected because an exclusion deletes nothing and the quotes live in two other capabilities' tables.

## ADR impact
Follows ADR-0004 and ADR-0005 (no new action; the removal runs inside the existing purge and exclusion actions). **ADR-0004 amendment:** a value still carries its evidence (source, model, task, time, confidence), but the quote may be deleted when its source mail is purged or excluded; the database then accepts a null quote only together with `quote_removed_at`. A person's edit still wins. NOTES.md holds the text to add (builds cannot edit `docs/`).

## Wiring
Forms: the sender exclusion form already calls `POST /capture/exclusions`; it shows its existing error on 503.

Navigation: None.

## Access
Read: any member reads these rows through the existing select policies.

Write: only the two definer functions, reached from the purge and exclusion routes (admin, as today).

Filter: RLS by `workspace_id`; the functions also filter on `app.workspace_id`.

Volume: a mailbox can pass 1000 items, so ids come from one query and each table is updated by one set-based statement (`source_id = any(ids)`), no per-row loop.

Access columns: `quote_removed_at` is set only by the functions.
