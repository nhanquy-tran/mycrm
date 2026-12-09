Depends on: #173, #79
Touches: memory, apps/api/src/app.ts, apps/api/src/main.ts, apps/api/src/capabilities/onboarding/routes.ts, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx

# Company playbook memory: who we sell to, how, our stages

Story: US-0804
Feature: F-08
Requirement IDs: MEM-40..49

## Why

US-0804: an owner wants a company playbook (who we sell to, how we sell, our stages) so the AI works the way the company sells. ADR-0006 keeps memory append-only and applies playbook changes only after a person approves. This item stores the playbook as versioned entries, seeds the stages entry from the sales-process interview (#79), lets admins edit on a settings page, and gives AI tasks one read function.

## What changes

- Migration `packages/db/migrations/NNNN_playbook_versions.sql` (`NNNN` = next free number on main): table `playbook_versions` (owner: memory), append-only.
- Three fixed sections: `audience` (who we sell to), `approach` (how we sell), `stages` (our stages). Each edit appends a version; the current entry is the highest version.
- Memory exports `readPlaybook`, `savePlaybookSection` and `seedStagesEntry` from its `index.ts`.
- `playbookRoutes`: `GET /playbook` (any member) and `PUT /playbook/:section` (admin), mounted by `createApp` with the `memory` deps.
- The onboarding apply route also seeds version 1 of `stages` in its transaction.
- Web: `PlaybookPage` at `/settings/playbook`, linked as "Playbook" in the header for admins.

## Out of scope

- AI writing to the playbook; the weekly review that proposes changes (US-0805); a task that calls `readPlaybook` (the first AI caller adds it and wraps the text as data).
- Storing interview answers (ONB-41 stores none): `audience` and `approach` start empty and the admin writes them.
- Restoring a version, a version history screen, custom sections, deleting a version.
- Updating `stages` when stages change later outside the interview.
- Admission wiring (ADR-0005): edits are person edits behind the admin role; the admission function (US-0701) is not built yet, so its first caller wraps the save.

## Impact

- New: the migration, `apps/api/src/capabilities/memory/playbook*.ts` and tests, `apps/web/src/PlaybookPage.tsx`, an API client file, one isolation-harness fixture for `playbook_versions` in `packages/db/src/isolation.db.test.ts` (an existing file, edited by the build).
- Edited: the files named in `Touches`.
- No new dependency; ADR-0001, 0004, 0006, 0010 followed; no new ADR.
