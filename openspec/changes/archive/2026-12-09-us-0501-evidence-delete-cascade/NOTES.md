# Notes

## Summary

- Added `packages/db/migrations/0020_evidence_delete_cascade.sql`: `public.evidence_delete_for_record()` (security definer, `search_path = ''`, RLS-bypass owner check raising 42501, revoked from public) and `after delete` row triggers on `contacts`, `companies`, `deals`, `tasks`, `notes`.
- Migration applied to the local database; 8 of 11 scenarios in `evidence-delete.db.test.ts` pass.

## Test concerns

`apps/api/src/capabilities/evidence/evidence-delete.db.test.ts`, helper `appCode` (lines ~52-60): in the `catch` it runs `reset role` BEFORE `rollback to savepoint s`. After the expected error the transaction is aborted, so `reset role` itself fails with 25P02 ("current transaction is aborted"), and the helper throws instead of returning the error code. The order must be `rollback to savepoint s` first, then `reset role`.

Failing only because of this (the migration raised/behaved as designed; the error is thrown by the helper's cleanup, not by the code under test):
- EVD-60 the function is definer-only, on every records table, and the app role still cannot delete directly (direct delete refused as the app role)
- EVD-65 a failing evidence delete keeps the record and its rows
- EVD-65 an owner that does not bypass RLS makes the record delete fail

I did not change the code to work around this. The debugger decides.

## Debugging

Root cause (all 3 failures, same): the test helper `appCode` in `apps/api/src/capabilities/evidence/evidence-delete.db.test.ts` ran `reset role` before `rollback to savepoint s` in its `catch`. After the expected error the transaction is aborted (25P02), so `reset role` threw and the helper never returned the error code. The migration behaved as designed (developer's analysis confirmed).

Evidence: green.log shows 25P02 at line 57 (`reset role`) for EVD-60, EVD-65 (failing evidence delete), EVD-65 (owner without RLS bypass); the other 8 tests pass.

Verdict: **test** (helper cleanup order; the assertions are unchanged and check the scenarios as written).

Change: swapped the two statements, so `rollback to savepoint s` runs first, then `reset role`. No assertion or data touched; no code change.

Result: `npx vitest run` on the file passes 11/11; `npm run check` passes (typecheck, lint, 350 tests). I did not run `pack-gates.sh` (not an allowed command here); it is worth running before the PR.

## Docs to update

- `docs/platform-notes.md`, next to the `accept_invitation` line: `evidence_delete_for_record` (US-0501) needs an owner that bypasses RLS (`rolsuper` or `rolbypassrls`) and fails closed (42501) otherwise, so record deletes roll back; hosting gate #30 must keep that.
