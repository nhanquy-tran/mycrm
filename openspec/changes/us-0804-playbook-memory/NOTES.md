# Notes

## Docs to update

- `docs/product/feature-map.yml`: US-0804 status once built (completion review adds it).

## Summary

- Migration `0038_playbook_versions.sql` (append-only, RLS, select/insert grants, audit trigger on insert/update/delete as the coverage test requires).
- `memory/playbook.ts`: `readPlaybook`, `savePlaybookSection` (advisory lock + version check, same-body no-op, 23505 to 409), `seedStagesEntry`, `playbookRoutes`; mounted in `app.ts` and `main.ts`; onboarding apply seeds `stages` in its transaction.
- Web: `PlaybookPage`, `createPlaybookApi`, `/settings/playbook` route, admin-only "Playbook" header link.
- Verified by the MEM-40..49 tests. Against a database that had the first draft of 0038 applied (insert-only audit trigger), `audit/coverage.db.test.ts` and `customisation.db.test.ts` failed with "no audit trigger: playbook_versions"; the file now has the full trigger, so a fresh database (CI) is expected to pass. I could not reset the local database (psql denied), so that re-run is still pending.

## Follow-ups

- When the admission function (US-0701) lands, wrap the playbook save in it (a person edit of company memory).

## Debugging

Failures: `audit/coverage.db.test.ts` (WSP-85) and `customisation/customisation.db.test.ts` (CUS-01), both "no audit trigger: playbook_versions".

- Root cause: environment, not code or test. `checkAuditCoverage` reads the live `public` schema. The shared test database recorded `0038_playbook_versions.sql` as applied from the first draft (insert-only audit trigger, which fails the coverage check `tgtype & 29 = 29`). `migrate` skips names already in `schema_migrations`, so the corrected file is never re-applied there.
- Evidence: `packages/db/migrations/0038_playbook_versions.sql` lines 24-25 create the full `audit_row_change` trigger (after insert or update or delete, for each row), same form as 0032..0037. The focused green run passed. The failure reproduces with `npx vitest run` on both files against the stale database. I could not query the database to confirm the stale trigger directly (psql denied), so this is inferred from the developer's note above and the evidence here.
- Verdict: code correct, tests correct, spec not involved. No code or test changed.
- Needed action: rebuild the test database (drop it, then `npm run db:migrate`). CI starts from a fresh database. Not a fix attempt, so the 3-attempt limit is not reached.
