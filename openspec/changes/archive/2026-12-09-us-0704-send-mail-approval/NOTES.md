# Notes

## Summary

Added `0036_outbound_mail.sql` (table, transition trigger, RLS, audit, `mailbox_has_scope`), `connectionHasScope`/`GMAIL_SEND_SCOPE` (connections), `existingContactEmails` (records), `proposeSendMail`/`sendMailHandler` (decisions) and the handler registration in `apps/api/src/main.ts`. Verified by `send-mail.db.test.ts` (DEC-60, 61, 62, 66, 67 pass against Postgres) and the isolation harness fixture.

## Test concerns

- `apps/api/src/capabilities/decisions/send-mail.db.test.ts`, DEC-63 (line 227): the rollback case calls `withWorkspace(pool, ws, ...)` without an actor, and its first statement is an `update proposals`. The audit trigger (ADR-0010) raises `audit actor not set`, so the test fails before the handler runs and never reaches `abort after handler`. The other DEC-63 steps pass. The call needs an actor (for example `person(member.user)` as the last argument). I did not change code to work around it.
- Task 1.1 (`send-mail.test.ts`, unit tests with fake lookups for DEC-60, DEC-61, DEC-63) does not exist in the repo; I cannot write tests, so it is left unticked. DEC-60, DEC-61 and DEC-63 are covered by the db test meanwhile.
- `node .factory/core/scripts/module-check.mjs` and `pack-gates.sh` were not run (the shell asked for approval); `npm run check` otherwise passes except the test above.

## Debugging

One failure in `.factory/tmp/green.log` and `check.log`: `DEC-63 approving queues one row and sends nothing` (`send-mail.db.test.ts`), expected `abort after handler`, got `audit actor not set`.

- Root cause: the rollback step calls `withWorkspace(pool, ws, fn)` with no actor. Its first statement is `update proposals`, and the audit trigger (ADR-0010, `0007_audit_log.sql`) raises `audit actor not set` for `mycrm_app` when `app.actor_kind` is unset. The test therefore failed before the handler ran. The code is right; this matches the developer's test concern and the archived us-0105 and us-1003 fixes.
- Evidence: `withWorkspace` takes the actor as its 4th argument (`workspaces/context.ts`), and every other call in the file passes one. After the change DEC-63 passes together with the file's other six tests.
- Verdict: test.
- Change: `send-mail.db.test.ts` DEC-63 rollback case, passed `person(member.user)` as the 4th argument to `withWorkspace`. No assertion changed.
- Result: `npm run check` passes (166 files, 764 tests). I did not run `pack-gates.sh`: the shell asked for approval, and it is not on my allowed list.

## Docs to update

- `docs/decisions/README.md`: add the row `| [0012](0012-outbound-mail.md) | Outbound mail is a stored outbox row sent after commit | proposed |` (0011 is also missing from the index; take the next free number if 0012 is taken).
- `docs/platform-notes.md`: add "Gmail send needs the `gmail.send` scope, a restricted scope; the owner adds it to the OAuth app before any send works."
- `docs/platform-notes.md`: add "`mailbox_has_scope` (#172) is a security-definer function like `list_sync_targets`: it reads past forced RLS only while its owner bypasses RLS (hosting gate #30); otherwise every scope check is false and no send proposal is stored."

## Follow-up

- Part (b), follow-up issue: delivery worker, IDs DEC-70 to DEC-79: worker pass with `list_outbound_mail_workspaces()`, at most 20 rows per workspace, claim-then-send at most once; the Gmail sender (RFC 822, RFC 2047 subject); `not-approved` and `abandoned` closes; 30-day expiry of undecided send proposals (rejected with `expired`); `redact_decided_send_proposals(interval)` with a `create or replace` of the proposals transition trigger function; the 30-day outbox purge only after the summary is redacted; the platform-notes line for its definer functions.
