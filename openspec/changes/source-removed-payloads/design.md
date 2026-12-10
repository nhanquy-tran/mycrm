# Design

## Decisions
- **Facts need no remover.** `facts` has no quote column; the quote is `field_values.quote` read through `evidence_id` (`memory/facts-read.ts`). #287 nulls it for the same keys. This change adds `sourceRemoved` (true when the evidence row has `quote_removed_at`; false for an AI fact with a quote; absent for person facts) to the fact entry in `packages/shared/src/index.ts` and in `listFactsPage`. The fact's `object` is the value and stays.
- **Reuse #287.** Same key list (item uuid and `account:messageid`), same transaction on the caller's client, same fail-closed rule (42501 unless the owner has `rolsuper` or `rolbypassrls`), same hyphen code `source-removed`. `removeProposalSourceText` runs `removeProposalQuotes`, then `removeProposalPayloads`; it is bound in `main.ts` (purge) and `app.ts` (exclusion store) in place of `removeProposalQuotes`. An empty key list runs no query.
- **Which payloads.** Every status, including `approved` rows whose handler has not run: workspace from `app.workspace_id`, `source_type = 'message'`, and (`source_id = any($1)` or some element of `payload->'items'` (only if it is a JSON array) has `sourceId = any($1)`), and `payload->>'sourceRemoved' is null`. The last condition makes a second run change 0 rows. The tombstone keeps only `kind`: an agent's free-form payload cannot be told apart from ids. No undo function is registered in code and undo data is the `inverse` column, which holds no mail text.
- **Status.** A pending match is rejected in the same statement (`status = 'pending'` guard, `decided_by` null, `decided_at` now, `reject_reason = 'source-removed'`), because a backfill proposal can match on a later item and #287 matches only the proposal's own `source_id`. Approve runs its handler in the same transaction as the status change (`decide.ts`), so a row is pending (rejected here) or already done; a removal that overlaps an approval waits on the row lock. `approved` without `done` persists only for `send-mail`, whose payload holds an outbox id and no mail text; the scrub still tombstones it if its source matches and the row stays `approved` (delivery reads `outbound_mail`, not the payload).
- **Guard.** The `proposals_guard_transition` replacement is a full copy of the highest-numbered version on main at build time plus, for `current_user <> 'mycrm_app'` only, one exception: `payload` may change to `{"kind": <old kind>, "sourceRemoved": true}`, together with the pending-to-rejected exception from #287. `mycrm_app` still cannot touch `payload` (no column grant, trigger refuses). The migration runs `revoke execute ... from public`, then `grant execute ... to mycrm_app`.
- **Never log mail text.** The failure path logs no payload and no quote.

## HTTP answers
No new route. `POST /capture/exclusions`: a failed removal is 503 and the rule is not stored; disconnect keeps its 503 when the purge fails. 400, 404 and 409 are unchanged.

## Data model
No new table or column. One function (`-- owner: decisions`) and one trigger function replacement. RLS, the audit trigger and force RLS on `proposals` exist; the isolation harness gets a proposal fixture with a tombstoned payload. Retention: removed text is gone for good; `sourceRemoved` stays. Existing rows keep their payload until a purge or exclusion.

## Contracts
`FactEntry` gains optional `sourceRemoved: boolean`. The proposal list does not return `payload` (`proposal-list.ts` reads none), so no proposal view changes.

## Failure modes
Database failure, or a function owner without `bypassrls` (42501): the caller's transaction rolls back, the route answers 503, payloads and rules are unchanged. No tenant set: 0 rows. A payload without an `items` array matches on `source_id` only, with no error.

## Alternatives
Delete the proposal row: rejected, the inbox history and audit trail need it. Scrub only known kinds: rejected, an agent's `propose_change` payload is free-form and may hold mail text. A trigger on mail deletion: rejected, an exclusion deletes nothing.

## ADR impact
Follows ADR-0004 (as amended by #287), ADR-0005 and ADR-0012. No new or changed ADR.

## Access
Read: members, through the existing select policies.

Write: only the definer function, reached from the purge and exclusion routes (admin, as today).

Filter: RLS by `workspace_id`; the function also filters on `app.workspace_id`.

Volume: one set-based statement over the key list (a mailbox can pass 1000 items), no row loop.

Access columns: `payload` and `status` change only through the function or the decide path.
