# ADR-0004: Every AI-written value carries evidence; people win

Status: accepted (2026-12-09)

## Decision
- An AI-written field value is stored with: source object (message, event, transcript, note), quote span, model, task, time, confidence 0-1. A database constraint refuses an AI-written value without evidence.
- Values keep full history. A person's edit is a value with source `person` and always wins over AI values until that person or another person changes it.
- Values below the workspace confidence threshold (default 0.75) go to the decision inbox instead of the record.
- The quote span is deleted, not redacted, when its source mail is purged (mailbox disconnect) or excluded (sender, domain). Only the quote is deleted; the value and the rest of the evidence stay, and the ledger shows the quote as removed. Mail text in proposal payloads is removed the same way. The database accepts a null quote only together with `quote_removed_at`. (Owner decision 10 Dec 2026; #287, #314.)

## Consequences
Records read the current winning value from a view; the "why?" popover reads the ledger.
