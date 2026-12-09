# Design: meetings in the timeline

## Decisions a builder could get wrong

- **Build order.** #63 and #72 are open specs, so `openspec/specs/` has neither; this delta uses ADDED only. Build after both merge. The change `us-0603-record-timeline` (REC-60..69) fixes the cursor, merge key and 503 rules; this change extends them: `kind` `meeting` sorts between `mail` and `note`, `at` is the event's `starts_at` read as microsecond UTC text, `id` is `meeting:<uuid>`, compared as text.
- **Attendee addresses.** `syncCalendar` collects `attendees[].email` plus `organizer.email`, applies `lower(btrim())`, drops empty values and duplicates, keeps the first 200. A missing, non-array or malformed `attendees` stores `{}`; it never fails the upsert, so it cannot wedge the sync token (#72). A cancelled tombstone stores `{}`. Only addresses are stored: no names, no response status.
- **Matching.** Contact: `attendees @> array[lower(btrim(email))]`. Deal: its contact's email. Company: attendee in its contacts' emails (the same at most 500 distinct addresses as mail; more answers 503, REC-67 unchanged) or any attendee whose part after the last `@` equals `lower(btrim(companies.domain))` (exact match, so `sub.acme.test` and `notacme.test` do not match `acme.test`). A company with a blank or null domain matches by contacts only. A free-mail domain set by a person (`gmail.com`) matches every such attendee; the person set it, and the PR body says so.
- **Only confirmed events.** `status = 'confirmed'` only; cancelled tombstones never appear. Null `summary` stays null; an all-day event shows `allDay: true` with its 00:00 UTC start.
- **Cross-capability read.** `capture` exports `listMeetings(workspaceId, { addresses, domains }, before, limit)`; `records` never reads `capture_calendar_events` (rule 9). It runs under the workspace helper and returns at most `limit + 1` rows, ordered `(starts_at, id)` descending, with the three-part keyset from #63.
- **Mail is data.** `summary` is returned as a string, never parsed, never logged.
- **HTTP answers** are #63's (400, 401, 404, 503). A failing meetings read fails the whole timeline with 503, no partial list.
- **Order vs the open timeline change.** This change must build after `us-0603-record-timeline`; it edits the same `timeline.ts`, so the order matters and `Depends on` says so.

## Data model

- `packages/db/migrations/NNNN_capture_attendees.sql` (`NNNN` = next free number; never fixed here): `alter table capture_calendar_events add column attendees text[] not null default '{}'` with `check (cardinality(attendees) <= 200)`; a GIN index on `attendees`; `grant update (attendees) on capture_calendar_events to mycrm_app`. Table owner `capture`, tenant column `workspace_id`, forced RLS and the ADR-0010 audit trigger already exist from #72; the trigger records the column name only, never the addresses.
- Retention: attendees live and die with the event row (workspace cascade); the purge of a disconnected account's events (a follow-up of #72) also removes them. Existing rows get `{}`.

## Contracts

- `TimelineEntryView` gains `{ kind: "meeting"; id; at; summary: string | null; startsAt; endsAt; allDay }` in `packages/shared/src/records.ts`, already re-exported. No web UI uses it yet.
- `listMeetings` is the only new export of `capture`.

## Failure modes

- Meetings read fails: 503, nothing returned (REC-76).
- Malformed attendee payload in sync: stored as `{}`, sync continues (REC-70).
- Events synced before the migration have no attendees and do not appear until Google re-sends them.

## Access

- Read: any member or viewer, enforced by forced RLS on `capture_calendar_events`, `contacts` and `companies`.
- Write: only the capture store (actor `system`) writes `attendees`; no route writes it.
- Filter: RLS on `app.workspace_id` plus the record's addresses and domain.
- Volume: the read is `limit + 1` rows in SQL; the GIN index serves the address match, the domain match scans the workspace's events (fine at M1 volume).
- Access columns: `workspace_id` is in no update grant; no new access column.

## Alternatives

- A separate `capture_event_attendees` table: normalised but a second table, policies and trigger for one array; rejected as larger.
- Matching in `records` after loading all events: breaks rule 9 and loads whole tables.

## ADR impact

- Follows ADR-0010, rule 9 and rule 6. No new ADR: attendee addresses are the same class of data as contact emails and mail senders, are not logged, and have the event's retention.
