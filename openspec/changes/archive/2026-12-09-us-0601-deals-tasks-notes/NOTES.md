# Notes

## Summary

- `packages/db/migrations/0015_deals.sql`: `contacts_id_workspace_key`, then `pipeline_stages`, `deals`, `tasks`, `notes` (owner records, composite same-workspace FKs, exactly-one-link checks, forced RLS, policies, grants, audit triggers).
- `apps/api/src/capabilities/records/`: `helpers.ts` (validation, link rule, keyset cursors, generic CRUD mount), `stages.ts`, `deals.ts`, `tasks.ts`, `notes.ts`, mounted from `routes.ts`.
- `packages/shared/src/records.ts`: `PipelineStageView`, `DealView`, `TaskView`, `NoteView`.
- Verified by `records.db.test.ts` (REC-20, 21, 25, 26) and `routes.test.ts` (REC-21..24, 27..29), all passing against real Postgres.

## Test concerns

- `packages/db/src/isolation.db.test.ts` (WSP-60, WSP-61) now fails: "no fixture for deals / notes / pipeline_stages / tasks". The developer cannot edit that file (permission denied), and `.factory/overlay/developer.md` requires one fixture per new tenant table. It needs fixtures for `pipeline_stages`, `deals`, `tasks` (insert a deal, then a task with `deal_id`) and `notes` (same). Not worked around in code.

## Debugging

- **WSP-60 / WSP-61 (`packages/db/src/isolation.db.test.ts`)**
  - Root cause: migration 0015 adds tenant tables `pipeline_stages`, `deals`, `tasks`, `notes`, but the isolation harness had no fixture for them. The harness reported "no fixture for <table>" (fixture and allowlist checks). The migration's RLS, policies, owner comments and audit triggers were not at fault, since only `fixture` findings appeared.
  - Evidence: `.factory/tmp/green.log` lists exactly those four findings. The other catalog checks (rls-enabled, rls-forced, policy, owner, role) are not reported.
  - Verdict: test (the harness data is incomplete, as the developer noted). The code is correct.
  - Change: added four fixtures to `fixtures`. `pipeline_stages` and `deals` insert one row each. `tasks` and `notes` insert a deal and then a row linked by `deal_id`, which satisfies the exactly-one-link check. No assertion was changed.
  - Result: `npm run check` passes (62 files, 272 tests, including the db tests).
  - Not run: `bash .factory/core/scripts/pack-gates.sh` was not permitted in this session.

## Docs to update

- `docs/architecture.md` / feature map: none required beyond marking US-0601 built.
