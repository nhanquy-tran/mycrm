# ADR-0015: Imported values: source kind import, people win, undo data

Status: accepted (owner, 2026-12-10; proposed by the spec writer, #295)

## Decision
- A value written by applying an import batch has source kind `import` and the batch id. It is not AI evidence (no quote, no model) and not a person edit.
- A person's edit wins (ADR-0004): an import never overwrites a field a person edited, and never records a person edit.
- Each applied row keeps the created record id, or the previous values of the fields it changed, in `import_rows`, so a later undo can restore them. A batch that fails mid-way is `partial` and lists the rows applied.
- One audit event per batch; row-level audit triggers still record ids only.
- Undo (7 days after apply, admin only) deletes created records only if nobody edited them or linked notes, tasks, deals, field evidence, memory facts, custom values, stage checks or transcripts, restores changed values unless changed since, then clears previous_values and written_fields.
- HubSpot sync (#299) keeps a `hubspot_links` row per synced object: the HubSpot object id and the local record id, no personal values. When a person erases or deletes the record, the link stays with `record_deleted_at` set, so the next sync never recreates the record. The HubSpot id is a pseudonymous key the customer's own HubSpot account issued; it goes when the workspace is deleted (owner, 2026-12-10).
- Audit volume: `import_rows` keeps its row-level audit triggers (ADR-0010), with no exception. A batch is capped at 20,000 rows and an event holds ids and column names only, so a full import, apply, undo and purge adds at most about 100,000 small events per batch. Revisit only if `audit_events` growth becomes a hosting cost (owner, 2026-12-10).

## Retention
- An applied batch and its rows (which hold imported and previous personal values) are kept 30 days after apply, then purged by the existing worker job. An unapplied preview still expires after 24 hours (ADR-0014). No identifier is hashed here.
