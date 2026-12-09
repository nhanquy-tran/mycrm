# Design: merge suggestions

## Decisions a builder could get wrong

- **Pair key is unordered.** Columns `contact_a`, `contact_b` with `check (contact_a < contact_b)` and `unique (workspace_id, contact_a, contact_b)`. Inserts use `on conflict do nothing`; two concurrent scans leave one row per pair. The kept contact is chosen at accept time: the older `created_at`, then the smaller id. The list view shows both contacts, marking which is kept.
- **Rules, highest wins per pair** (`scoreContactPair`, pure): same `lower(btrim(email))` 95 `same_email`; same normalised full name (first and last, lower-cased, whitespace collapsed) and same non-null `company_id` 90 `same_name_same_company`; same normalised name and the same non-free email domain on both (`isFreeMailDomain` from US-0401) 80 `same_name_same_domain`; same phone after stripping non-digits, at least 7 digits, 60 `same_phone`. Nothing else scores. Two colleagues at one domain with different names never match (US-0403). A null or empty field never matches another null or empty one.
- **Scan reads contacts only through `recordsReader(client)`**: a bounded query that returns distinct candidate pairs (joined on the normalised keys in SQL) with the fields `scoreContactPair` needs, ordered by `(contact_a, contact_b)` ascending, at most 500 per page, after a keyset cursor `(contact_a, contact_b)` the caller passes (none for the first page). `suggestMerges` loops: score the page, insert its matches with `on conflict do nothing`, advance the cursor to the page's last pair, and stop when a page returns fewer than 500 pairs. So stored pairs (pending, accepted or rejected) never hide newer duplicates, and records never reads entity-resolution's table. Memory holds one page at a time. Scan runs as actor `person`, inside the caller's workspace transaction.
- **Accept, one transaction, guarded, advisory locks before row locks** (the resolver's order in #73: `email:<address>` advisory lock, then the contact row it fills, so accept and a resolve never wait on each other in opposite order). In order: (1) read the suggestion and, without a lock, the dropped contact's identity addresses and its normalised `contacts.email` (`lower(btrim(email))`, if non-null); (2) take `pg_advisory_xact_lock(hashtextextended(workspace_id || ':' || 'email:' || address, 0))` for each of those addresses in sorted order; (3) `select ... for update` both contacts in id order (`contact_a`, then `contact_b`), so two accepts that share a contact (K,D and D,E) queue instead of deadlocking; a missing contact means the suggestion is gone (404); (4) re-read the dropped contact's addresses under the locks: if one is not in the locked set (a resolve added it in between), answer 409 `merge_conflict` with everything rolled back, and a retry takes the new lock; (5) `update merge_suggestions set status = 'accepted' ... where id = $1 and status = 'pending' returning` (no row: 404 `not_found` if the id does not exist, else 409 `already_decided`, which only a rejected row can cause); (6) re-point the dropped contact's `entity_identities` rows to the kept contact (`on conflict do nothing` on the unique key, then delete leftovers), and insert `(workspace_id, 'email', <dropped contact's normalised email>)` for the kept contact with `on conflict do nothing`, because a hand-typed contact has no identity row (US-0401 has no backfill) and without it the address would resolve to nobody and create a new duplicate; (7) `recordsWriter(client).mergeContacts(keepId, dropId)`: update `deals.contact_id`, `tasks.contact_id` and `notes.contact_id` from the dropped to the kept contact (tables from #58; a task or note keeps exactly one link), then delete the dropped contact. Records exports the columns it moves as `CONTACT_LINKS`; the ENT-35 completeness test reads every foreign key that references `contacts` from `pg_constraint` and fails unless each is in `CONTACT_LINKS`, is `entity_identities.contact_id` (moved above) or is `merge_suggestions.contact_a`/`contact_b` (cascade on purpose), so a later table with a contact link cannot be missed. Never rely on a cascade: deleting a contact would delete its tasks and notes and its email identities and set its deals' `contact_id` to null, which would erase value and let the address create a new duplicate. Every suggestion that names the dropped contact, including the one just accepted, is deleted with it by the cascade; the audit log keeps the `accepted` update and the delete. So `accepted` is never visible after commit, and a repeated or losing accept answers 404 `not_found` (the losing accept waits on the contact row locks in step 3, then finds the dropped contact gone). Suggestions on the kept contact stay.
- **The kept contact's values win** (ADR-0004: a person's edit wins; no AI-written value without evidence): nothing is copied from the dropped contact. Its full row stays in the audit log (delete event).
- **Evidence of the dropped contact is deleted with it.** Its values are not kept, so its `field_values` rows have nothing left to prove; #96's `after delete` trigger on `contacts` (owned by evidence) removes them in the same transaction, with audit events. This change adds no evidence write path. Moved deals, tasks and notes keep their own evidence (their ids do not change), and the kept contact's evidence rows are untouched (ENT-35). Moving evidence onto the kept contact would need an evidence-owned function and is not part of this change.
- **Reject** is `update ... set status = 'rejected' where id = $1 and status = 'pending'`; same 404/409 rule. A rejected pair is never re-suggested because its row stays.
- **Admission (ADR-0005).** Merge defaults to `suggest`: this change only writes suggestions, and the accept route is a person action (session, role `member` by the non-GET default; `viewer` gets 403). No AI, agent or token path calls accept; auto-merge is out of scope, so the autonomy level is never read here. Settings for `do_and_tell` merges follow with the admission function.
- **HTTP answers.** Malformed `status`, `limit` (1..100, default 50) or cursor 400 (`invalid_request`, `invalid_cursor`); non-uuid `:id` 404 before any query; unknown id or another workspace's row 404; already rejected 409 `already_decided`; already accepted 404 `not_found` (the row went with the dropped contact); an address added to the dropped contact mid-accept 409 `merge_conflict`; viewer 403; no session 401; database failure 503 and the transaction rolled back.
- **List:** keyset on `(created_at, id)` descending, filter `status`: `pending` (default) or `rejected`; anything else 400.

## Data model

```sql
-- owner: entity-resolution
-- needs contacts_id_workspace_key from #58's migration, so this migration sorts after it.
create table merge_suggestions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  contact_a uuid not null,
  contact_b uuid not null,
  score integer not null check (score between 1 and 100),
  reason text not null check (reason in ('same_email', 'same_name_same_company', 'same_name_same_domain', 'same_phone')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (contact_a < contact_b),
  unique (workspace_id, contact_a, contact_b),
  foreign key (contact_a, workspace_id) references contacts(id, workspace_id) on delete cascade,
  foreign key (contact_b, workspace_id) references contacts(id, workspace_id) on delete cascade
);
```

- Tenant column `workspace_id`; app role `mycrm_app`; enable and force RLS; one policy each for select, insert, update, delete on `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; grants select, insert, update, delete; `audit_row_change('id', 'workspace_id')` trigger (#10); fixture in the isolation harness; index `(workspace_id, status, created_at desc, id desc)`.
- Contact FKs are composite on `contacts_id_workspace_key` (added by #58), so a suggestion can only name two contacts of its own workspace; ENT-38 covers isolation.
- Existing rows: starts empty; the first scan fills it. Retention: lives with the two contacts (cascade) and the workspace. Rejected rows are kept (a rejected row is what blocks a repeat); an accepted row is deleted with the dropped contact in the same transaction, and the audit log keeps the decision. Holds ids, a score and a reason code only: no mail text, never logged.

## Access

- Read: workspace members (viewer and up) through `GET /merge-suggestions`; RLS select policy.
- Write: members (scan, accept, reject); RLS insert/update/delete policies.
- Filter: the `workspace_id` policy on every query, plus `status`.
- Volume: list is paged (at most 100); scan reads candidate pairs in keyset pages of 500 joined in SQL and inserts each page before reading the next; no unbounded read.
- Access columns: `workspace_id` (set from the session by `withWorkspace`; never from the body); no request field sets `contact_a`, `contact_b`, `score`, `reason` or `status` directly (the server sets them; the user only chooses accept or reject).

## Wiring

Forms: None.
Navigation: None.
API only; the merge suggestions page (list, scan, accept, reject) is #124.

## Contracts

`MergeSuggestionView` (local to entity-resolution, not in `packages/shared`): `{ id, score, reason, status, keep: ContactView, drop: ContactView, createdAt }`, with `ContactView` from `@mycrm/shared`. List returns `{ suggestions, next }`; scan returns `{ created }`; accept returns `{ keepId }`; reject returns 204. `mergeContacts` is additive to records' index through `recordsWriter` (from #73). No device API or extension change.

## Failure modes

- Any database error in scan, list, accept or reject: 503, transaction rolled back. Accept never leaves the contact deleted with the suggestion pending, or the identities moved without the merge (ENT-39).
- A contact deleted between list and accept: its suggestions are gone, so accept answers 404.
- Race of two accepts: the second waits on the contact row locks, then finds the dropped contact and the suggestion gone: 404 `not_found`. Race of an accept and a reject: the `status = 'pending'` guard lets one win; an accept after a reject answers 409 `already_decided`, a reject after an accept answers 404 `not_found`.
- Unique violation on moved identities: handled by `on conflict do nothing`, not surfaced.
- A resolve adds an address to the dropped contact between the unlocked read and the locks: 409 `merge_conflict`, rolled back; a retry succeeds.
- A scan runs every page in one transaction; if an accept deletes a contact mid-scan, an insert can fail on the contact foreign key: 503, the scan rolls back and a retry works. The candidate-pair joins on `lower(btrim(email))` and the normalised name have no expression index; the builder checks the plan on a workspace of a few thousand contacts.
- No model, router or external call.

## Alternatives

- Match on every write instead of a scan: spreads cost over every capture and races with resolve locks; a scan is simpler and idempotent.
- Merge by cascade from a delete: rejected, it erases tasks, notes and identities.
- Copy missing values onto the kept contact: more useful, but needs evidence rows for each value (F-05); deferred.

## ADR impact

Follows ADR-0003, ADR-0004 (kept values win), ADR-0005 (merge is `suggest`; accept is a person's decision) and ADR-0010 (audit trigger). No new or changed ADR; the new data is ids and codes under the workspace's retention. #59 (records pages) is not a dependency because no code of it is called; order versus it does not matter. #58 is a dependency: accept moves its `deals`, `tasks` and `notes` links and the suggestion FKs use its `contacts_id_workspace_key`. #96 is a dependency so that its evidence trigger exists before the first merge and the dropped contact's evidence is always deleted, never orphaned.
