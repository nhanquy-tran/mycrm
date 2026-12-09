# Design: record timeline

## Decisions a builder could get wrong

- **No new table.** The timeline reads `capture_items` (released only), `notes` and `audit_events`. Nothing is copied, so nothing can drift.
- **Which mail belongs to a record.** A contact: mail whose sender address equals `lower(trim(contacts.email))`. Neither #69 nor #72 fixes the format of `capture_items.sender`, so `listReleasedMail` normalises it in SQL and accepts both a bare address and a `From` header: `lower(trim(coalesce(substring(sender from '<([^<>]+)>\s*$'), sender)))`. `Ann <Ann@Acme.test>` and ` ann@acme.test ` both match `ann@acme.test`; the input addresses are normalised the same way in code before the query. No change to #69 or #72 is needed. A company: mail from any of its contacts' emails, at most 500 distinct addresses. `records` reads up to 501; if there are more than 500 the request answers 503 `{"error":"unavailable"}` and no source is read, because dropping addresses would silently hide history (REC-67). A deal: mail from its contact's email. A record with no email has no mail entries, not an error (REC-63). Held items never appear: they have not passed the sender and thread checks.
- **Cross-capability reads go through `index.ts` (rule 9).** `capture` exports `listReleasedMail(workspaceId, addresses, before, limit)`; `audit` exports `listRowChanges(workspaceId, table, rowId, before, limit)` (the existing `AuditQuery` has no row filter). `records` reads its own `notes`. Each runs under the workspace helper.
- **Merge in code, page by a three-part key.** Each source returns up to `limit + 1` entries older than the cursor, ordered `(at, kind, id)` descending; `mergeTimeline` sorts the union by the same key and takes `limit`. `kind` compares as a string, a change's `id` numerically, other ids as text. Per source the `kind` is constant, so the SQL keyset is: same `kind` as the cursor, `(at, id) < (cursor.at, cursor.id)`; a `kind` that sorts before the cursor's, `at <= cursor.at`; after it, `at < cursor.at`. `at` is read with `to_char(... 'YYYY-MM-DD"T"HH24:MI:SS.US')` (UTC), never through a JS `Date`, which drops microseconds. Cursor is base64url of `<at as microsecond UTC text>|<kind>|<id>`; `at` is the mail's `received_at`, the note's `created_at` or the event's `occurred_at`. `limit` 1..100, default 50. A malformed cursor or `limit` answers 400 before any query.
- **Changes show who and which columns, never values.** The audit trigger stores only column names, so `change` entries carry `operation`, `changedColumns`, actor kind and id. Viewers and members can therefore see a record's change history while `GET /audit` stays admin-only; name this in the PR body.
- **Mail is data.** Subject and snippet are returned as strings, never parsed or acted on, and never logged. A null subject or snippet stays null.
- **Fail closed.** If any source or the record lookup throws, the request answers 503 `{"error":"unavailable"}`; a partial timeline is never returned because it would hide history.
- **HTTP answers.** Non-uuid `:id` 404 before any query; missing or another workspace's record 404; bad cursor or limit 400; no session 401; viewers and members may read; database failure 503.

## Data model

None. No table, column, grant or migration; existing rows are untouched, and nothing new is stored or retained.

## Failure modes

- Record lookup, mail, notes or audit read fails: 503, nothing returned.
- A company with more than 500 distinct contact emails: 503, nothing returned, no source read.
- A note deleted after it was listed simply is not in the next page; the cursor holds a key, not a row, so a deleted cursor row does not end the list.

## Access

- Read: any member or viewer of the workspace, enforced by forced RLS on `capture_items`, `notes`, `audit_events` and the record tables.
- Write: none; the routes are GET only and write no audit event.
- Filter: RLS on `app.workspace_id`, plus the record's id, its sender addresses or its note link.
- Volume: every source is limited to `limit + 1` rows in SQL; none is loaded whole. Company mail is bounded by the 500-address cap. The mail read filters on the normalised sender expression, so it scans the workspace's released mail with no index; fine at M1 volume. A later change can add an expression index on `(workspace_id, <normalised sender>, received_at desc)` owned by capture; this change adds no migration. The audit read filters on `table_name` and `row_id`, which `0007_audit_log.sql` does not index (only `(workspace_id, occurred_at desc, id desc)`); also accepted at M1 volume, and an audit-owned index is a later change.
- Access columns: none are written.

## Contracts

- `packages/shared/src/records.ts` gains `TimelineEntryView`, a union on `kind` (`mail`, `note`, `change`), re-exported through the existing index line.
- Response `{ entries: TimelineEntryView[], next: string | null }`; an entry `id` is `<kind>:<source id>`.

## Alternatives

- A materialised `timeline_events` table: faster reads but a new table to keep in sync with three owners; rejected as larger than needed.
- One SQL `union all` from `records`: simplest query, but `records` would read `capture_items` and `audit_events` directly, breaking rule 9.

## ADR impact

- Follows ADR-0010 (audit stays append-only; this change only reads it) and rule 9. No new ADR, no migration.
