# ADR-0015: Imported values: source kind import, people win, undo data

Status: proposed (spec writer, #295)

## Decision
- A value written by applying an import batch has source kind `import` and the batch id. It is not AI evidence (no quote, no model) and not a person edit.
- A person's edit wins (ADR-0004): an import never overwrites a field a person edited, and never records a person edit.
- Each applied row keeps the created record id, or the previous values of the fields it changed, in `import_rows`, so a later undo can restore them. A batch that fails mid-way is `partial` and lists the rows applied.
- One audit event per batch; row-level audit triggers still record ids only.
- Undo (7 days after apply, admin only) deletes created records only if nobody edited them or linked notes, tasks, deals, field evidence, memory facts, custom values, stage checks or transcripts, restores changed values unless changed since, then clears previous_values and written_fields.

## Retention
- An applied batch and its rows (which hold imported and previous personal values) are kept 30 days after apply, then purged by the existing worker job. An unapplied preview still expires after 24 hours (ADR-0014). No identifier is hashed here.
