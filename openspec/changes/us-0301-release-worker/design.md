# Design: release held mail in the worker

## Decisions a builder could get wrong

- **The issue says "apps/api/src/worker entry"; the worker is `apps/worker/src/main.ts`.** Build there, importing capture through `@mycrm/api/capture` (the subpath export #72 adds; the build starts after #72 merges, so it exists).
- **Never call a model in the sync.** #72's sync keeps its rejecting router stand-in for `insertHeldItem`. The worker builds one release store once with the capture store constructor (pgCaptureStore over pool and createCaptureRouter) and passes it to `runReleaseTick`; the tick never builds a store itself, so options added to the store later (#126's resolver) apply to every release. The sync keeps its own store; the two stay separate.
- **Real router, fail closed.** `createCaptureRouter` wraps `createPlatformRouter({ inWorkspace, env, fetch, encryptionKey })`. With no `ANTHROPIC_API_KEY` and no workspace setting, the router answers `provider_error` and `processHeldItem` keeps the item held. No SDK import outside `packages/ai` (ADR-0007).
- **Order in a tick:** sync, then release, via `runOnce` (sequential; one job's failure does not stop the next). Release also runs when sync is off (no Google credentials), because items may already be held. The in-flight flag that #72 adds to the worker skips an overlapping tick; main's worker has no such flag today, so the build starts only after #72's code is merged, not just its spec.
- **Items are processed one at a time, oldest first, at most 50 per workspace per tick**; the rest wait for the next tick. Only retryable items are listed: `status = 'held' and kind is null and (held_reason is null or held_reason not in ('sender', 'thread', 'input_invalid'))`. Items held by an outage or any other router error keep `kind` null and are retried every tick (CAP-07); an outage or cap answer is a cheap refusal. Items held by a final verdict (`sender`, `thread`) or by input the router rejects (`input_invalid`, the same every time for the same row) also keep `kind` null, so without this filter they would fill every batch, spend model calls each tick and starve newer mail (CAP-61, CAP-66). It is a deny list on purpose: an unknown router error stays retryable rather than stranded. Personal and internal items have `kind` set and are never listed (CAP-34).
- **Guard and idempotency are already in `processHeldItem`** (`where status = 'held' and kind is null`); a repeat or a race cannot release twice. Null subject or snippet is handled by CAP-09.
- **No HTTP route** is added, so there are no new status codes and no user input to validate.
- **Errors logged by the worker** carry the workspace id, source id and error code only; never subject, snippet or sender (privacy ADR, CLAUDE.md rule 6).
- **Listing is a batch, not an API list**: oldest first with a fixed limit and no cursor, because each processed item leaves the list (released, kind set, or held by a final verdict) or is retried on purpose.

## Data model

- No new table. `list_held_workspaces()` (`-- owner: capture`): `language sql stable security definer set search_path = ''`, `returns setof uuid`, `select distinct workspace_id from public.capture_items where` the retryable predicate above `order by workspace_id`; `revoke execute ... from public`; `grant execute ... to mycrm_app`. Same pattern as `session_lookup` (0003). It returns ids only, no mail text. Platform-notes caveat: it bypasses forced RLS only while the function owner is a superuser or has bypassrls (until hosting gate #30); CAP-60's test runs as `mycrm_app`.
- New partial index in the same migration (0016 is already applied, so its index is left as is): `capture_items_retryable_held_idx on capture_items (workspace_id, received_at) where` the retryable predicate. It serves both the function and the per-workspace list, so final-verdict rows are never scanned.
- RLS, grants, audit, retention and existing rows on `capture_items`: unchanged. The worker connects as `mycrm_app`; every item read and write runs in the item's workspace context.
- No new stored or logged data, so no new ADR.

## Access

- Read: a workspace's held items are read only inside that workspace's context (`capture_items` select policy); `list_held_workspaces()` exposes workspace ids only.
- Write: unchanged; `processHeldItem` writes as the `system` actor in the item's workspace.
- Filter: `workspace_id = $1` plus the retryable predicate, served by the new partial index.
- Volume: the function returns one uuid per workspace with a backlog (bounded by workspace count, aggregated in SQL by `distinct`); item reads are limited to 50 per workspace.
- Access columns: none new.

## Contracts

- `listHeldWorkspaces(pool): Promise<string[]>`, `listHeldSourceIds(workspaceId, limit): Promise<string[]>` on the store, `runReleaseTick({ pool, store }): Promise<void>` (the store is the capture store; the tick uses only its `processHeldItem` and `listHeldSourceIds`) and `createCaptureRouter({ pool, env, encryptionKey, fetch }): AiRouter`, exported through `capture/index.ts`. `processHeldItem` and `insertHeldItem` keep their signatures. No shared types, no device API.

## Failure modes

- `list_held_workspaces()` fails: log, return, nothing changes; next tick retries (CAP-65).
- `listHeldSourceIds` fails for one workspace: that workspace is skipped, others continue (CAP-63).
- `processHeldItem` throws for an item: reported by ids and code, remaining items continue (CAP-63).
- Router outage, invalid output, cap denial or no provider: item stays held with the reason recorded (CAP-64, CAP-68).
- Worker crash mid-item: the item is still held and unclassified; retried next tick.
- A long tick: up to 50 items with three sequential model calls each, per workspace, can run past the 60 s interval with many workspaces. The overlap guard skips the next tick (CAP-67), so the backlog drains over later ticks; nothing runs twice.

## Alternatives

- Retry final-verdict items with a delay (order by last attempt): rejected, it needs a new column and still spends model calls on mail whose verdict will not change; re-checking after exclusion rules change is a separate story.
- Treat `invalid_output` as final too: rejected, it is usually a transient model fault and CAP-07 requires such items to be retried. Accepted risk: a row that always gets invalid output is retried every tick, and 50 of them in one workspace would fill its batch; a retry delay for that case belongs to the later re-check story.

- A per-workspace loop over `workspaces`: rejected, it needs the same cross-tenant list; the id-only function is the smallest one.
- Release inside the sync right after `insertHeldItem`: rejected, it couples sync to a model call and the cost gate.
- A job queue table: rejected as heavier than needed; `kind is null and status = 'held'` already is the queue.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0005 (release only reads and classifies; no send), ADR-0007 (router only), ADR-0010 (audited writes as `system`), the privacy and egress ADRs (egress recorded by the router). No new or changed ADR.
- Order with other open changes: #72 must be merged (worker config and the `./capture` export); #88 (exclusion rules) also edits `capture/index.ts`, and whichever builds later merges the exports. #126 (resolve on release) adds resolver options to the capture store and assumes no change runs the release step; either order works, because this change takes the store from the worker: whichever builds later passes the resolver options where the worker constructs the release store.
