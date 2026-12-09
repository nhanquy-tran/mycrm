# mycrm rules for the spec writer

The architect sent back most day-1 and day-2 specs for the same gaps. Cover each one in the design and, where it changes behaviour, in a scenario.

- **Every failure has an HTTP answer.** For each route list the status and error code: malformed id or body 400 (a non-uuid `:id` is 404 and is rejected before any query), not found or another workspace's row 404, a unique clash 409, a role refusal 403, no session 401, a database or provider failure 503. Never let a validation problem surface as 503.
- **Inputs that can be empty.** Say what happens to null or empty fields from mail (subject, snippet, signature). Nothing may stay held or fail forever because a field is missing.
- **Writes are idempotent and guarded.** Inserts from sync, capture or backfill use `on conflict do nothing` (or update) on a stated unique key; a state change names its guard (`where status = 'held'`) so a retry or a race cannot apply it twice.
- **Lists use keyset pagination** on `(created_at, id)`, a cursor that survives deletes, a malformed cursor answers 400, and a stated page limit (PostgREST-style reads never rely on more than 1000 rows).
- **Fail closed.** If a check, classifier, model call or the cost gate fails, the mail or value stays held or unwritten and the reason is recorded.
- **Data model:** every table has `workspace_id`, ENABLE and FORCE RLS with the `app.workspace_id` policy, `-- owner: <capability>`, the audit trigger (ADR 0010), an isolation-harness fixture, and names trimmed or normalised before unique checks. Never fix a migration number.
- **Dependencies:** list in `Depends on:` only the issues whose code this change calls; do not add an issue just because it comes earlier in the plan.
- **Size:** at most 12 scenarios; titles start with the requirement ID; IDs never clash with `openspec/specs` or other open changes (grep `openspec/`).
- **Privacy:** prompts carry the minimum mail text, wrapped as data; no mail text in logs, errors or the egress log (see the privacy and egress ADRs in `docs/decisions/README.md`).
- **Requirement ID range:** if the issue body has a `Requirement IDs:` line, use only that range. Parallel spec runs clash otherwise.
- Never put an edit under `docs/` (platform notes, architecture, ADRs) in `tasks.md`: builders cannot edit `docs/`. Put the exact line to add in the design and in a "Docs to update" list in NOTES.md; the lead adds it on the build branch.
