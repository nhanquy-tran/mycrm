# ADR-0006: Living memory is bi-temporal and append-only

Status: accepted (2026-12-09)

## Decision
- Raw sources (messages, events, transcripts, notes) are immutable episodes.
- Facts (subject, predicate, object) derived from episodes carry `valid_from`, `valid_to` (when true in the world) and `recorded_at`, `retired_at` (when we learned or retired it), plus evidence as in ADR-0004.
- A contradicting fact retires the old one (sets `valid_to` and `retired_at`); nothing is deleted. Queries can ask "as of" a date.
- A person's correction is a fact with source `person` and the highest trust.
- The weekly memory review proposes playbook changes; they apply only after approval.
