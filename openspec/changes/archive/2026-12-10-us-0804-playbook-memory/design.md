# Design: playbook memory

## Decisions a builder could get wrong

- **Table `playbook_versions`**: `id`, `workspace_id`, `section` (check in `audience|approach|stages`), `version int` (>= 1), `body text` (trimmed, 1 to 2000 characters, checked in SQL), `source` (`person`|`seed`), `actor_id uuid` null, `created_at default now()`. Unique `(workspace_id, section, version)`. Current entry = highest version per section.
- **Append-only**: `mycrm_app` gets `select, insert` only; no update or delete grant or policy. Rows leave only with the workspace (`on delete cascade`). Retention: kept for the life of the workspace.
- **Save is race safe, not a blind overwrite**: `PUT /playbook/:section` takes `{ body, expectedVersion }` (`0` when the section has no version). In one transaction the store takes `pg_advisory_xact_lock` on `(workspace, section)`, reads the max version, answers 409 `version_conflict` when it differs from `expectedVersion`, else inserts `max + 1`. The unique index is the backstop (23505 maps to 409). A body equal to the current one writes nothing and answers 200 with the current version.
- **Seed**: `seedStagesEntry(client, names)` inserts `stages` version 1 (`source = 'seed'`, names joined by newline) with `on conflict (workspace_id, section, version) do nothing`. Onboarding apply calls it inside its existing workspace transaction, through `memory/index.ts`, so a seed failure rolls the stages back (503). It runs only on a successful first apply; the 409 path never reaches it; an existing `stages` entry is never replaced.
- **Evidence (ADR-0004)**: no AI-written value reaches the playbook. Versions are written by an admin (`actor_id` set) or seeded from stages an admin confirmed.
- **Roles**: GET for any signed-in member (viewer included); PUT admin only, checked before the handler. The workspace comes from the session only.
- **HTTP answers**: no session 401; non-admin PUT 403; unknown `:section` 404 before any query; malformed body, null, blank, non-string or over-long `body`, bad `expectedVersion` 400 `invalid_playbook` (never 503); stale version 409 `version_conflict` carrying the current version number only; database failure 503 `unavailable`.
- **Audit (ADR-0010)**: audit trigger `audit_row_change('id', 'workspace_id')` on insert; the actor is the admin (kind `person`), also for the seed. Audit rows hold ids and column names, never the text.
- **Privacy**: playbook text is company strategy, never logged; errors carry codes only. AI callers MUST wrap `readPlaybook` output as data (rule 6) and send only the sections they need.
- **AI read**: `readPlaybook(client)` runs in the caller's workspace transaction, reads the latest row per section (`distinct on (section) ... order by section, version desc`, at most 3 rows), and throws `playbook_unavailable` on a database error; callers never fall back to defaults.

## Wiring

Forms: `PlaybookPage` has one textarea and one "Save" button per section; Save calls `PUT /api/playbook/:section` with the loaded version. Success shows "Saved" and the new version; 409 shows "changed by someone else, reload"; 400 shows the 2000-character limit; 503 or a network failure says nothing was saved; typed text stays in every failure case. A non-admin sees the text read-only and no Save.
Navigation: a "Playbook" link in `WorkspaceHeader` for admins to `/settings/playbook`; `Root` routes that path to `PlaybookPage`. Members and viewers who open the URL see read-only text.

## Data model

`playbook_versions` as above; owner `memory`; `workspace_id not null references workspaces(id) on delete cascade`; ENABLE and FORCE RLS with the `app.workspace_id` policy for select and insert; audit trigger; isolation-harness fixture; names trimmed before storing. Existing rows: none. Workspaces whose stages exist already get no seed; their `stages` entry starts empty and the admin can write it.

## Access

- Read: workspace members, by the `playbook_versions_select` policy.
- Write: admins through the route as `mycrm_app` under the insert policy; the seed runs as the admin who applied the stages.
- Filter: every query filters `workspace_id` (RLS) and `section`.
- Volume: one row per edit; reads return at most 3 rows; no table-wide aggregate.
- Access columns: `workspace_id`, `section`, `source`, `actor_id` are insert-only (no update grant) and never taken from the body.

## Contracts

Exported from memory `index.ts`: `readPlaybook`, `savePlaybookSection`, `seedStagesEntry`, `playbookRoutes`. `GET /playbook` answers `{ entries: { audience, approach, stages } }`, each an entry (`section`, `version`, `body`, `updatedAt`) or `null`. The web page declares its own response type; nothing is added to `packages/shared`. The apply response is unchanged. No device API or extension impact.

## Failure modes

- Insert, lock or read error: transaction rolls back, 503 `unavailable`, nothing partial.
- Seed fails during apply: the whole apply rolls back, no stage and no entry.
- No tenant set: RLS shows no rows and rejects inserts; another workspace's rows are invisible.

## Alternatives

- Playbook as facts in the US-0801 store: that table is limited to contacts, companies and deals and deletes with a record; a workspace-level playbook needs its own life cycle. Rejected.
- One mutable row per section: loses the versions the issue asks for. Rejected.

## ADR impact

Follows ADR-0001, ADR-0004, ADR-0006 (append-only; approval of AI-proposed changes is US-0805) and ADR-0010. No new ADR.
