# Tasks

Start only after #72 (and #69) are merged.

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/capture/purge.db.test.ts` (real Postgres, as `mycrm_app`): CAP-40 to CAP-46 and CAP-48.
- [ ] 1.2 `apps/api/src/capabilities/connections/google.test.ts`: CAP-47 and the modified ONB-07 scenarios; routes through `createApp` with an injected store and purge.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_capture_purge.sql`: delete policies and grants, `mailbox_email_in_use` (design, Data model).

## 3. Connections (`apps/api/src/capabilities/connections/`)

- [ ] 3.1 `store.ts`, `types.ts`: `remove` runs the optional callback in its transaction and returns the deleted email; `mailboxEmailInUse`.
- [ ] 3.2 `routes.ts`: confirm check, impact route, transaction-then-revoke order, 503 mapping.

## 4. Capture (`apps/api/src/capabilities/capture/`)

- [ ] 4.1 `purge.ts`: `purgeMailboxData` and `mailboxDataImpact`; export through `index.ts`.

## 5. Wiring

- [ ] 5.1 `apps/api/src/main.ts`: pass the capture purge in the connection deps.
- [ ] 5.2 Run `npm run check` and fix failures.
