## Summary
- Migration `0050_transcript_facts.sql`: `field_values.start_seconds` (integer, check >= 0) and the decisions-owned definer trigger function `decisions_remove_transcript_proposal_quotes()` on `transcripts` delete (42501 unless the owner bypasses RLS; rejects pending proposals with `source-removed`, nulls quotes). `proposals_guard_transition` and `evidence_delete_for_source` are untouched (the guard from 0049 already allows these updates).
- Evidence store, `field-evidence.ts`, routes and shared types carry `startSeconds` (`null` when none). It is optional in the types because existing tests build these objects without it; the real store always returns it.
- Verified: `start-seconds.db.test.ts` (MTG-37) and the second MTG-45 scenario (no-bypass owner) pass against the real database; the first MTG-45 scenario cannot pass (see below).

## Test concerns
- `apps/api/src/capabilities/meetings/evidence-delete.db.test.ts`, test "MTG-45 pending proposals are rejected, decided ones lose their quote, and no transcript text remains" (around line 218-224). After the expected 23514 from `update proposals set payload ...`, the transaction is aborted. The catch block then calls `t.owner("rollback to savepoint o")`, but `t.owner` first runs `reset role` (line 43), which fails with 25P02 "current transaction is aborted" before the rollback can run. So the test fails on its own helper, whatever the code does. The rollback should use the raw client (as `appCode` does), or `owner` should not be used for it. Everything before that point (rejection, quote removal, foreign/message rows untouched, no transcript text, audit) passed up to line 222.

## Debugging
- **MTG-45 pending proposals are rejected, decided ones lose their quote, and no transcript text remains** (`apps/api/src/capabilities/meetings/evidence-delete.db.test.ts`)
  - Root cause: the test's catch block called `t.owner("rollback to savepoint o")`; `owner` runs `reset role` first, which fails with 25P02 in the aborted transaction (as the developer noted). The 23514 from the update was raised as expected, so the code is right.
  - Evidence: failure at line 43 (`reset role`), code `25P02`; after the change all 4 tests in the file pass against the database.
  - Verdict: test.
  - Change: added an `ownerCode` helper (mirrors `appCode`: savepoint, run, rollback to the savepoint on error with the raw client, return the error code) and used it for the payload update. The assertion `expect(code).toBe("23514")` is unchanged.

## Docs to update
- `docs/decisions/0013-transcripts.md`: add "Evidence and proposal quotes taken from a transcript are deleted with it; a proposal citing a transcript holds no transcript text in its payload." Part b widens this to `memory_facts` quotes when it ships their trigger.
- `docs/product/feature-map.yml` F-17: fact extraction stays open until part b (extraction route and proposals) is built.
