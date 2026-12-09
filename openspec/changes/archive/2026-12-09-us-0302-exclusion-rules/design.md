# Design: exclusion rules

## Decisions a builder could get wrong

- Normalize once at the API, enforce in the database. `addExclusion` stores `value` trimmed and lowercased; the kind check and `unique (workspace_id, kind, value)` live in the migration, so a duplicate is rejected by the constraint, not by a count-then-insert. The route maps `23505` to 409.
- Writes run as the caller. `addExclusion` and `removeExclusion` write through the workspace helper with actor `{ kind: "person", id }`, so the audit trigger records who changed the rules.
- No update path. Rules are add and remove only; there is no update grant, so `workspace_id`, `kind` and `value` cannot change after insert.
- The route defaults do the role gating. `GET` needs viewer and `POST`/`DELETE` need member, with no extra role declaration; viewers read but cannot add or remove.
- Fail closed. A store error answers 503 and no row is added or removed.
- Validate before the store. `kind` must be one of the three; `value` is trimmed, must be 1 to 254 characters, a `domain` must look like a host name (no `@`), and an `address` must look like an email address. Anything else answers 400 `{"error":"invalid_request"}`.
- Build on #69, do not recreate it. #69 creates `apps/api/src/capabilities/capture/`, its `index.ts`, `store.ts` and a `Deps` key. This change adds `exclusion-store.ts` and `exclusions.ts`, appends its exports to that `index.ts`, and adds the `Deps` key `captureExclusions`. US-0301 (#71) and US-0304 (#72) also append to these files and to `specs/capture/spec.md`; this change owns IDs CAP-10 to CAP-19 and uses CAP-10 to CAP-17 (#69 has CAP-01 to CAP-09, #72 CAP-20 to CAP-29, #71 CAP-30 to CAP-34).
- Migration number. `NNNN` takes the next free number on main at build time; the spec never fixes it.
- Admission. The admission function (ADR-0005) is planned in F-07 and does not exist yet. Adding and removing a rule are plain member settings writes gated by the existing session and role middleware, like other settings routes; when F-07 lands these routes move behind it with the rest.

## Data model

`packages/db/migrations/NNNN_capture_exclusions.sql` (`NNNN` = next free number on main):

```sql
-- owner: capture
create table capture_exclusions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('domain', 'address', 'label')),
  value text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, kind, value)
);
```

- Tenant column `workspace_id`; the app connects as `mycrm_app`. RLS enabled and forced; select and delete policies on `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`, insert policy `with check` on the same expression.
- Grants to `mycrm_app`: select, insert, delete. No update grant, so no column can change after insert. `workspace_id` is set from the workspace context, never from caller input.
- `unique (workspace_id, kind, value)` makes two concurrent adds of the same rule end with one row.
- ADR-0010 audit trigger `audit_row_change('id', 'workspace_id')`; the store passes actor `person` so writes satisfy WSP-82.
- Retention: a rule lives until a member removes it or the workspace is deleted (cascade). Existing rows: none.

## Contracts

- `packages/shared/src/index.ts` gains `ExclusionKind` (`"domain" | "address" | "label"`) and `ExclusionRuleView` (id, kind, value, createdAt).
- `GET /capture/exclusions` → 200 with `ExclusionRuleView[]` newest first. `POST` `{ kind, value }` → 201 with the rule; 400 invalid, 409 duplicate, 403 for a viewer. `DELETE /capture/exclusions/:id` → 204; 404 unknown or another workspace, 403 for a viewer. Every route answers 503 `{"error":"unavailable"}` on a store failure.
- The capture `index.ts` exports the store type and `pgExclusionStore` for later capture work (US-0301). No device API and no change to `packages/ai`.

## Failure modes

- Store or database failure on list, add or remove: 503 and no row created or removed.
- Duplicate add: unique violation mapped to 409; the existing rule is unchanged.
- Delete of a rule in another workspace or already removed: 404; the other workspace's rule is untouched.
- Malformed body, or a value empty, over 254 characters or not matching its kind: 400 before the store is called. A non-uuid `:id` answers 404 before any query.

## Alternatives

- Hard-code the rules in the sender check: rejected, the story is that a member decides, so rules must be stored and editable.
- Let the web call the database directly: rejected, every read goes through the API under the workspace context.
- One `value` column with no kind, inferred from an `@`: rejected, a label and a domain can collide, and an explicit kind keeps matching unambiguous.

## Access

- Read: `mycrm_app` in the rule's workspace reads its own rows; `GET` returns only the session workspace's rows through RLS.
- Write: only members through the API (default `POST`/`DELETE` role); the store writes as actor `person`.
- Filter: every query runs in the workspace transaction, so RLS limits reads and writes to `app.workspace_id`.
- Volume: no row cap in this change. `GET` returns the newest 500 rules (`order by created_at desc, id desc limit 500`), well under the 1000-row read limit. The sender check in US-0301 is expected to match by an indexed lookup on `(workspace_id, kind, value)`, never by reading this list, so a longer list never weakens exclusion.
- Access columns: `workspace_id` is set from context and has no update grant, so a caller cannot move or change a rule's workspace.

## Wiring

- Forms: the add form (kind select, value input) calls `POST /api/capture/exclusions`; success shows the rule in the list, failure shows an `.alert` and keeps the input. Each Remove button calls `DELETE /api/capture/exclusions/:id`; success removes the row, failure shows an inline `.alert` and keeps the list.
- Navigation: `Root.tsx` adds `/exclusions` inside the shell; `WorkspaceHeader.tsx` shows an "Exclusions" link for `admin` and `member`. Viewers who open the URL see the rules read-only and "Only members can manage exclusion rules." Styling uses `.page`, `.button`, `.alert` and `.muted` from `apps/web/src/styles.css`.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0010 (audited writes) and CLAUDE.md rule 6 (mail is data: a rule is compared, never executed).
- ADR-0005: not applied yet; see Admission above.
- No new ADR: `capture_exclusions` is ordinary tenant data; the stored `value` is a domain, address or label needed for matching, not a secret.
