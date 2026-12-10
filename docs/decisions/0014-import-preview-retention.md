# ADR-0014: Import preview rows are stored for 24 hours, then purged

Status: accepted (owner, 2026-12-10; proposed by the spec writer, #294)

## Decision
- An import dry run stores the mapped values of each CSV row in `import_rows.data` (personal data: names, emails, phones) so a later commit applies exactly what the person previewed. The raw file and the header text are never stored.
- A batch expires 24 hours after creation. Reads treat an expired batch as gone; the worker deletes expired batches and their rows through a security-definer function (`import_purge_expired()`), so an idle workspace keeps nothing past 24 hours plus one worker tick.
- Error rows store the error code only, never cell text. Cell values are never logged, put in errors, the audit log (ids only) or the egress log; no model reads them.
- Both tables have `workspace_id`, forced RLS and the ADR-0010 audit trigger. No identifier is hashed here, so no HMAC is involved.

## Retention
- Preview rows: 24 hours. Batch rows (counts and mapping, no cell text) go with them in the same delete. A later commit change may keep a committed batch longer and must update this ADR.
- Amended by ADR-0015: an applied batch is kept 30 days for undo.
