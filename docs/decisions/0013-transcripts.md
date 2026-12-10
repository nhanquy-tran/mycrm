# ADR-0013: Uploaded transcripts

Status: accepted (owner, 2026-12-10)

## Context
Members upload meeting transcripts (Google Meet, Teams, Fireflies, Granola exports). They hold what people said and are as sensitive as mail.

## Decision
- A transcript and its segments are stored per workspace under forced RLS, readable only by members and viewers of that workspace.
- Transcript text is untrusted data: stored verbatim, shown as text, never treated as instructions, never written to logs, errors or audit rows (audit carries ids only).
- Retention: until the uploader or an admin deletes it, until the mailbox owning its linked calendar event is purged, or until the workspace is deleted. No automatic expiry.
- Deleting a transcript deletes the evidence quotes taken from it (`field_values`, `review_items`) in the same transaction, through a definer-only database function; the app role has no direct delete on the ledger.
- Quotes taken from a transcript (evidence, review items, proposals) are deleted with it; a proposal citing a transcript holds no transcript text in its payload, and facts keep only their value, never the quote.
- Summaries of a transcript are derived rows, kept and deleted with it; the model sees emails masked.
- Fact extraction from a transcript is admitted as the AI (system actor), so the workspace's autonomy levels apply to the facts it writes; the calling person's role is checked by the route.

## Consequences
Deletion is complete for stored text and quotes; a failing evidence delete keeps the transcript.
