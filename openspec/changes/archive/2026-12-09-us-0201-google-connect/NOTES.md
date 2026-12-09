# Notes: us-0201-google-connect

## Test concerns

- `packages/db/src/isolation.db.test.ts` (WSP-60, WSP-61) now fails with `mailbox_connections [fixture] no fixture for mailbox_connections`. The file says "later changes add their own entry here": it needs a `mailbox_connections` entry in `fixtures` (insert a row as owner for the workspace: needs a `users` row for `user_id`, `provider 'google'`, `account_email`, `scopes`, `refresh_token_ciphertext 'v1.a.b.c'`; the audit trigger needs `app.actor_kind = 'system'`, as the `ai_egress_log` entry does). I cannot edit test files. Note the table's policies also require `app.user_id`, which the generic isolation check may not set; the test writer should check how `checkIsolation` reads rows for this table.
- I did not work around it in code. Everything else in `npm run check` passes (206 tests).

## Summary

- `packages/shared/src/secrets/`: AES-256-GCM `encryptSecret`/`decryptSecret` (`v1.<iv>.<tag>.<ct>`, AAD), `loadEncryptionKey`; exported only as `@mycrm/shared/secrets`. `MailboxConnectionView` in `packages/shared/src/connections.ts`.
- Migration `0010_mailbox_connections.sql`: table, forced RLS on workspace and user, column-limited update grant, audit trigger.
- `apps/api/src/capabilities/connections/`: `google.ts` (PKCE, signed `mycrm_connect` cookie, token exchange, scope/refresh/id-token checks, revoke), `store.ts` (sets `app.user_id` inside `withWorkspace`, passes the actor; `readRefreshToken` marks `error` on decrypt failure), `routes.ts` (start, callback, list, disconnect), `index.ts`.
- `app.ts` mounts the routes; `main.ts` calls `loadEncryptionKey` before `serve` and passes the `connections` deps.
- Verified by: `secrets.test.ts` (ONB-03, ONB-09), `google.test.ts` (ONB-01, 02, 03, 04, 05, 07), `connections.db.test.ts` against real Postgres (ONB-03, 06, 08, 09). All pass.

## Deviations

- `login_hint` is not sent on start: the session holds no email and the design's source for it is not in the session context. Optional for Google.

## Docs to update

- Add ADR-0009 "Secrets at rest" (text in design.md, "ADR impact").
- `docs/setup/oauth.md`: connecting needs the same client plus `gmail.readonly` and `calendar.readonly` scopes and redirect URI `${PUBLIC_URL}/api/connections/google/callback`.
- `.env.example`: add `TOKEN_ENCRYPTION_KEY=` (name only). I cannot edit `.env*`, so task 5.1 is not done.
- `docs/platform-notes.md`: `TOKEN_ENCRYPTION_KEY` is required at API start (base64 of 32 bytes).

## Debugging

- **WSP-60 / WSP-61 (`packages/db/src/isolation.db.test.ts`)**: root cause: the new table `mailbox_connections` (migration 0010) had no entry in the `fixtures` map, so `checkIsolation` reported `no fixture for mailbox_connections`. Evidence: `green.log` and `check.log`; the file says later changes add their own entry. Verdict: **test** (missing test data; the code is correct).
  - Change: added a `mailbox_connections` fixture (member user, `app.actor_kind = 'system'` for the audit trigger, provider `google`, scopes, ciphertext `v1.a.b.c`). No assertion changed.
  - Concern checked: the harness does not set `app.user_id`. That is safe: the policies need both settings, so the harness's insert, select, update and delete checks see denial or zero rows, which is what they expect.
- `npm run check`: typecheck, lint and all 208 tests pass.
