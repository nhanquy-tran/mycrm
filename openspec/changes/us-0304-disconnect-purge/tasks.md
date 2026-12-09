# Tasks

Start only after #72 (and #69) are merged.

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/capture/purge.db.test.ts` (real Postgres, as `mycrm_app`): CAP-40 to CAP-46, CAP-48 and CAP-49 through `createApp` with a stub Google fetch (CAP-43 concurrency with two pool clients).
- [ ] 1.2 `apps/api/src/capabilities/connections/google.test.ts`: the modified ONB-07 scenarios; routes through `createApp` with an injected store and purge.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_capture_purge.sql`: delete policies and grants, `mailbox_email_in_use` (design, Data model).

## 3. Connections (`apps/api/src/capabilities/connections/`)

- [ ] 3.1 `store.ts`, `types.ts`: `remove` and `upsert` run the shared purge step (advisory lock, `mailboxEmailInUse`, optional callback) in their transaction; `remove` returns the deleted email; `upsert` reads the old row `for update` and purges the old email only when it changed.
- [ ] 3.2 `routes.ts`: confirm check, impact route, transaction-then-revoke order, 503 mapping; the connect callback passes the purge to `upsert`.

## 4. Capture (`apps/api/src/capabilities/capture/`)

- [ ] 4.1 `purge.ts`: `purgeMailboxData` and `mailboxDataImpact`; export through `index.ts`.

## 5. Wiring

- [ ] 5.1 `apps/api/src/main.ts`: pass the capture purge in the connection deps.
- [ ] 5.2 Run `npm run check` and fix failures.
