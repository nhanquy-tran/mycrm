Story: US-0304
Feature: F-03
Implements #101
Depends on: #72
Touches: capture, onboarding, packages/db/migrations

# Disconnecting a mailbox purges its calendar events, held mail and sync state

## Why

US-0304 (#72) syncs mail and calendar events per connected Google account and, by design, leaves its cursors, calendar events (they hold `summary`, personal data) and held mail behind when the member disconnects. Disconnect (ONB-07) deletes the token, so the data of an account we can no longer read must go with it. Raised while fixing spec PR #87.

## What changes

- Migration `NNNN_capture_purge.sql`: delete policies and delete grants for `mycrm_app` on `capture_sync_state`, `capture_calendar_events` and `capture_items` (the last only for `status = 'held'`, enforced by the policy), and a `security definer` boolean function `mailbox_email_in_use(workspace, email)`.
- `DELETE /connections/google` now needs `?confirm=true`; it deletes the connection and, in the same audited transaction, the account's cursors, calendar events and still-held mail. A new `GET /connections/google/impact` returns the counts the member is about to lose, so the client can name them in a confirmation.
- `purgeMailboxData` (capture) does the deletes; `mailboxDataImpact` (capture) counts them; `mailboxEmailInUse` (connections) says whether another member still has the same mailbox connected, in which case nothing is purged.
- Reconnecting with a different Google account purges the old account's data in the connect transaction, with the same in-use check (CAP-49).
- Two members disconnecting the same mailbox at once are serialised by a transaction advisory lock per workspace and email, so exactly one purges (CAP-43).
- ONB-07 is modified: revoke now runs after the delete transaction commits, still best effort.

## Out of scope

- Records, evidence and anything derived from released mail: they keep their evidence until the record delete path (#96) runs.
- Released `capture_items` rows (already consumed).
- The settings page confirmation dialog (web): no connections page exists in `apps/web` yet, so nothing calls these routes today. The dialog belongs to the connections settings page, a follow-up issue with `Depends on: #101`. This change is API only (design, Wiring).
- Purge on workspace or user removal (already cascades), and a disconnect by an admin for another member.

## Impact

- New: `packages/db/migrations/NNNN_capture_purge.sql`, capture purge module `apps/api/src/capabilities/capture/purge.ts`.
- Changed: `apps/api/src/capabilities/connections/routes.ts` (disconnect and connect callback), `store.ts`, `types.ts`, `index.ts`; `apps/api/src/main.ts` (wires the purge into the connection deps).
