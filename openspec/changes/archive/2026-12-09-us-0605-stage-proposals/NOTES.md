# Notes

## Docs to update
None.

## Summary
- `packages/db/migrations/0043_stage_checks.sql`: `stage_checks` (owner records), unique pair key, cascade foreign keys, forced RLS, policies, grants, audit trigger.
- `records/stage-propose.ts`: task `stage.propose`, `STAGE_MIN_CONFIDENCE`, `proposeStageMoves`, `runStageProposeTick`, `moveStageFromProposal`; wired in `apps/api/src/main.ts` and `apps/worker/src/main.ts`.
- The handler reads the approver from `app.actor_id` (the approving person's id, as `send-mail.ts` does), because `StoredProposal` carries no `decided_by`. It is the same value #169 writes to `decided_by`.
- Verified: REC-90 to REC-99 in `stage-propose.test.ts` and `stage-propose.db.test.ts` (real Postgres) and the `stage_checks` isolation fixture all pass. `npm run check` (917 tests) and `npm run build` pass.
- Not run: `pack-gates.sh` and `module-check.mjs` were refused as needing approval in this environment. The records code imports other capabilities only through their `index.ts`.

## Note for the lead
- A pending proposal's evidence quote holds at most 200 characters from a released mail. As in #179's notes, if a later change purges released mail, it should also reject or redact pending proposals with that `source_id`.
- A failed or crashed check is never retried (lead decision: a once-only claim). If missed suggestions matter later, add a lease and attempts as #179's `deal_threads` does.
