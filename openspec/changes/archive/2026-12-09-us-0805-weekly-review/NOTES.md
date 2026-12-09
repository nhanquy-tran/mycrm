# Notes

## Docs to update

- `docs/platform-notes.md`: add "The `settings` action class has one approval handler, registered by customisation (#186); a new `settings` proposer adds a `payload.kind` case to that dispatch (memory adds `memory.playbook`)."
- `docs/platform-notes.md`: add "A worker job that runs with no tenant lists workspaces through a security-definer function returning ids only (capture: `list_held_workspaces`, memory: `list_review_workspaces`). Such a function works only while its owner bypasses RLS (hosting gate #30)."

## Test concerns

- `apps/api/src/capabilities/memory/review-schema.db.test.ts` (MEM-50): the `asApp` helper always passes two parameters `[ws, weekStart()]`, but the two statements it checks for 42501 (`update ... set week_start ... where workspace_id = $1` and `delete ... where workspace_id = $1`) use only `$1`. Postgres answers `08P01` ("bind message supplies 2 parameters, but prepared statement requires 1") before it checks grants, so the test cannot see 42501 whatever the migration does. The migration grants only `update (status, attempts, proposed, code, started_at, finished_at)` and no delete, as MEM-50 says. Fix: pass only `[ws]` to those two statements (or add `and $2::date = week_start`-style use of `$2`). Left unchanged.

## Summary

- Migration `0041_memory_reviews.sql`: `memory_reviews` (RLS enabled and forced, column-limited update grant, no delete, audit trigger) and `list_review_workspaces(week date)` (security definer, 42501 without RLS bypass, 10 ids, ordered, execute revoked from public).
- `memory/tasks.ts`: router task `memory.review`. `memory/review.ts`: `claimReview` (one upsert, job and run-now modes), `runPlaybookReview` (three transactions as in design), `runPlaybookReviewTick`, `applyPlaybookProposal`, `playbookReviewRoutes` (`POST /playbook/review`).
- `customisation/describe.ts`: `memory.playbook` case in `settingsHandler` (kept `custom_field_backfill`). `app.ts` mounts the route, `main.ts` gives memory the router, `apps/api/package.json` exports `./memory`, the worker runs `memory-review`.
- `apps/api/vitest.config.ts`: `review-kit.test.ts` is excluded from collection like the other kits (it holds helpers only).
- `savePlaybookSection` on main takes positional arguments `(client, section, body, expectedVersion, actorId)` and returns `{ ok: false, currentVersion }` for a conflict; the handler call follows main, not the object form in the proposal. The approver is read from `app.actor_id` on the approval's transaction.
- Verified against Postgres: `review.db.test.ts` (MEM-51, 52, 54, 55, 56, 57), `review-approve.db.test.ts` (MEM-53) and the isolation harness pass. MEM-50 fails only because of the test concern above. There is no `review.test.ts` or `review.routes.test.ts`; route behaviour is covered by MEM-55 in `review.db.test.ts`.

## For other changes

- #177 (us-0804-playbook-memory): this change calls the playbook save as stated in its proposal (passed client, caller's transaction, advisory lock taken there, source `person` with the actor, `version_conflict` on a stale version).
- #186 (spec merged in #229): owns `settingsHandler` in `customisation/describe.ts`, registered in `main.ts`. This change builds after it and adds the `memory.playbook` case there.
- #187 (spec PR 243): also adds a case (`custom_field_backfill`) to `settingsHandler`; whichever builds second keeps both cases. Owner: a kind-keyed registry in decisions would remove the cross-capability call (a later change to #169).
- #177: its PUT opens its own transaction; the save function it exports must not, so the approval's transaction holds the lock (MEM-53 rollback case).

## Debugging

**Failure:** `review-schema.db.test.ts` > "MEM-50 migration creates the table with forced RLS, column grants and the audit trigger".

- Root cause 1: the `asApp` helper bound `[ws, weekStart()]` to statements that use only `$1`. Postgres rejects the extra parameter at bind time (08P01), so the expected 42501 (column grant denial) was never reached.
- Root cause 2 (hidden behind 1): the permitted `update ... set attempts = 2` fires the audit trigger, which raises "audit actor not set" unless `app.actor_kind` is set. Other db tests set it to `system`.
- Evidence: `.factory/tmp/green.log`; after fix 1 the failure moved to P0001; after fix 2 the test passes.
- Verdict: **test** (data only; no assertion changed or loosened). The migration and code are correct.
- Change: in `apps/api/src/capabilities/memory/review-schema.db.test.ts`, bind `[ws]` only (and drop the unused `weekStart` import), and add `select set_config('app.actor_kind', 'system', true)` in `asApp`.
