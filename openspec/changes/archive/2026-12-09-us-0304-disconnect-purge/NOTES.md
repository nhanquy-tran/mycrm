# Notes

## Test concerns

- `apps/api/src/capabilities/capture/purge.db.test.ts`, CAP-40 ("another workspace, no workspace and released mail cannot be deleted"), line 198-199. Inside `asApp` the test deletes as `mycrm_app` in an open transaction on client `c`, then calls `await c.query("reset role")` and `countsOf(...)`. `countsOf` runs through `n(...)` on `pool`, which is a different connection, so it cannot see the uncommitted deletes and returns the original counts (`{ events: 1, held: 1, released: 1, cursors: 2 }` for workspace a, where the test expects `{ events: 0, held: 0, released: 1, cursors: 0 }`). `reset role` only affects `c`; it does not make the pool see `c`'s transaction. The `rowCount` check on the line before (`[2, 1, 1]`) passes, so the policies do the right thing. The count helper needs to take the transaction client (`c`) for this assertion.
- All other tests pass (9 of 10 in purge.db.test.ts; the rest of `npm run check` passed before this run except for this one, once migration 0023 was applied).

## Summary

- `packages/db/migrations/0023_capture_purge.sql`: delete policies and grants on the three capture tables (`capture_items` only for `status = 'held'`), and `public.mailbox_email_in_use` (definer, boolean).
- `capture/purge.ts`: `purgeMailboxData` and `mailboxDataImpact` (set-based SQL; held mail matched with `starts_with`).
- `connections/store.ts`: `remove` returns the deleted email and, with the purge callback, runs advisory lock, in-use check and purge in the same transaction; `upsert` reads the old row `for update` and purges the old email when it changed; `readMailboxImpact` for the impact route.
- `connections/routes.ts`: `GET /connections/google/impact`, `DELETE` needs `confirm=true`, 503 mapping, revoke after commit, connect callback passes the purge.
- `main.ts` wires the capture purge into the connection deps.
- Impact "shared" detection: `mailbox_email_in_use` also sees the asker's own connection, so the impact read deletes the asker's row inside a savepoint, checks, and rolls the savepoint back. The delete is never committed.

## Docs to update

- None.

## Debugging

### CAP-40 another workspace, no workspace and released mail cannot be deleted
- **Root cause:** the test deletes as `mycrm_app` in an uncommitted transaction on client `c`, then counted rows through `pool`, a different connection that cannot see those deletes. It got the original counts. The `rowCount` check `[2, 1, 1]` passed, so the delete policies are correct.
- **Evidence:** failure at `purge.db.test.ts:198` showed `{ events: 1, held: 1, released: 1, cursors: 2 }` for workspace A, which are the seed values.
- **Verdict:** test (not code, not spec). The scenario is checked as written.
- **Change:** `purge.db.test.ts`: `n` and `countsOf` take an optional client (default `pool`). The two assertions inside `asApp` pass `c`, which is reset to the owner role so it can see both workspaces. No assertion was removed or loosened. Also ticked task 5.2 in `tasks.md`.
- `npm run check`: typecheck, lint and 402 of 402 tests pass.

## Review fixes (PR #149)

- In-flight sync after a disconnect: `captureSyncStore` writes (cursor, calendar event, held mail) now run in a transaction that takes the same advisory lock as the purge (`lockMailbox` in `connections/store.ts`, exported from the connections index) and checks `mailbox_email_in_use` inside it; with no connection left it writes nothing (fail closed). `syncGmail` inserts held mail through the sync store instead of `pgCaptureStore`, so the guard covers it. New scenario and test: `CAP-41 a sync that read its targets before the disconnect writes nothing back`.
- `sync.db.test.ts` CAP-21 to CAP-26: setup now connects the account first (`connect(ws, address, ...)`), because the sync store writes only for a connected mailbox. No assertion changed.
- `0023_capture_purge.sql` (new in this PR, edited in place): `mailbox_email_in_use` also requires `p_workspace = app.workspace_id`; test `CAP-43 the in-use check answers only about the current workspace`.
- `types.ts` brace formatting.
