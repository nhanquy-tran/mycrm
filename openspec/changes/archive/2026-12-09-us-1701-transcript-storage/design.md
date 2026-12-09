## Decisions
- Capability `meetings` (created by #301). Names: `storeTranscript`, `getTranscript`, `listTranscripts`, `deleteTranscript`, `meetingRoutes`; reuses `readTranscript` (#301) and `existingContactEmails` (records index). Exported only through `index.ts`.
- Upload: `POST /transcripts?title=&calendarEventId=&dealId=`, body = file bytes. A `Content-Length` over 5 MB, or a body over it, is 413 `file_too_large`. `title` is trimmed, 1..200 chars, default `Untitled meeting`. `uploaded_by` and `workspace_id` come from the session, never the request.
- Transcript text is untrusted data like mail bodies: stored verbatim, shown only as text, never put in logs, errors or audit rows (the audit trigger carries ids only).
- Writes: the transcript row and all segments (one `unnest` insert) go in one transaction; any failure rolls everything back. Uploads are user actions and are not de-duplicated.
- Delete: RLS checks the workspace; "uploader or admin" is in the delete statement (`uploaded_by` = session user, or session role is admin). If `uploaded_by` is null (user removed) only an admin can delete.
- Quotes (same rule as mail: evidence leaves with its source): `field_values` and `review_items` rows with `source_type = 'transcript'` and `source_id = <transcript id>::text` are deleted by a security-definer trigger function `evidence_delete_for_source` (`-- owner: evidence`, same pattern and owner-bypass check as migration 0020) attached `after delete` on `transcripts`. The app role gets no delete grant on those tables. A failing evidence delete rolls the transcript delete back.
- Mailbox purge: `transcripts.calendar_event_id` references `capture_calendar_events(id) on delete cascade`, so the existing purge removes linked transcripts, segments and (through the trigger) quotes in the same transaction, with no code in `capture`. The cascade runs as the table owner, which must bypass RLS (same assumption as EVD-65/EVD-68). A transcript linked to an event and a deal is purged with the event. A mailbox still connected by another member keeps its events (CAP-43), so its transcripts stay.
- Links: the event must belong to the caller's workspace (insert policy checks the event's `workspace_id`; the foreign key takes a share lock, so an event purged concurrently makes the insert fail with 23503, answered 404 `not_found`). `deal_id` has a composite foreign key `(deal_id, workspace_id)` with `on delete set null (deal_id)`: deleting a deal keeps the transcript, unlinked.
- `matchedAttendees` is computed on read: the linked event's `attendees` through `existingContactEmails`. No event or no attendees gives `[]`; a lookup failure is 503.
- Lists: keyset on `(created_at, id)` descending, `limit` default 50, max 100. Segments keyset on `position` (`after`, default -1), `limit` default 500, max 1000. A malformed cursor, limit or `after` is 400 `invalid_request`.
- HTTP answers: no session 401; viewer on POST or DELETE 403; delete by a member who is not the uploader 403; malformed title, link id or query 400 `invalid_request`; unsupported or empty file 400 (`unsupported_format`, `empty`); file over 5 MB 413 `file_too_large`; non-uuid `:id` 404 before any query; transcript, event or deal of another workspace or missing 404 `not_found`; database failure 503 `unavailable`. A validation problem is never 503.
- Fail closed: if the store, a reader or the contact lookup fails, nothing is stored or returned.

## Data model
- `transcripts` (owner: meetings): `id`, `workspace_id` (cascade), `uploaded_by uuid references users(id) on delete set null`, `title`, `format`, `skipped_count`, `calendar_event_id` (cascade, above), `deal_id`, `created_at`; `unique (id, workspace_id)`; indexes on `(workspace_id, created_at desc, id desc)` and `calendar_event_id`.
- `transcript_segments` (owner: meetings): `id`, `workspace_id`, `transcript_id` with composite FK `(transcript_id, workspace_id)` on delete cascade, `position >= 0`, `speaker`, `start_seconds >= 0`, `text`; unique `(transcript_id, position)`.
- Both: ENABLE and FORCE RLS with the `app.workspace_id` policy; role `mycrm_app` gets `select, insert` on both and `delete` on `transcripts` only (segments go by cascade); no update grant, so links, uploader and text cannot change. Audit trigger (ADR 0010) and an isolation-harness fixture on both. The `transcripts` insert policy also requires `uploaded_by = app.user_id` and the same-workspace event check.
- Retention: until deleted by the uploader or an admin, purged with its linked mailbox, or removed with the workspace. No expiry. Existing rows: none.

## Contracts
- Response shape `{ id, title, format, skippedCount, calendarEventId, dealId, uploadedBy, createdAt, matchedAttendees }` stays local to `meetings` until a later change needs it in `packages/shared`. No device API or extension impact.

## Failure modes
- Store, event and deal lookup, contact lookup, evidence delete: 503, rollback, nothing stored or deleted (DELETE keeps the transcript and its quotes).
- Reader errors are 400/413, never 503. An evidence-delete owner without RLS bypass raises 42501 and keeps the transcript.

## Alternatives
- Keep the raw file in one text column: rejected, segments are needed for quotes and later summaries.
- Give the app role delete on `field_values`: rejected, the ledger stays append-only for it (EVD-06).
- Purge transcripts from `purgeMailboxData`: rejected, `capture` would write a `meetings` table; the cascade needs no cross-capability call.

## ADR impact
- Follows ADR-0003, 0004, 0010. Proposes ADR 0013 (`docs/decisions/0013-transcripts.md`). The decisions README row is added by the completion review.

## Access
- Read: any member or viewer of the workspace; RLS select policy on `workspace_id`.
- Write: members insert as themselves; the uploader or an admin deletes; nobody updates.
- Filter: every query is limited by RLS to the workspace; no per-user filter on reads.
- Volume: transcripts are paged (max 100) and segments are paged (max 1000); nothing is counted or aggregated in code.
- Access columns: `workspace_id`, `uploaded_by`, `calendar_event_id` and `deal_id` are set at insert from the session and checked links; no update grant exists.
