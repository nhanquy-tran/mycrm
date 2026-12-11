# Platform notes

Facts about the platform that caused or nearly caused defects. Add one line per fact, with the PR that found it.

- Windows dev machines: run npm scripts from Git Bash or PowerShell; Docker Desktop must be running for `docker compose`.
- The API refuses to start unless `SESSION_SECRET` has at least 32 characters (#4). docker-compose ships a dev-only default; self-hosters must override it.
- Forced RLS applies to the table owner; security-definer functions work only while the owner is a superuser or has bypassrls (hosting gate #30).
- `accept_invitation` (#6) is a security-definer function like `sign_in_with_identity`: it works only while its owner bypasses RLS, until hosting gate #30 gives it the `mycrm_auth` owner role.
- `evidence_delete_for_record` (#96) is a security-definer trigger function that deletes `field_values` rows for a deleted record. Its owner must bypass RLS (forced RLS, no delete policy), so it checks `rolsuper or rolbypassrls` for its owner and raises 42501 otherwise, failing the record delete closed. Hosting gate #30 must keep that owner able to bypass RLS.
- `createPool` logs and drops an idle client the server terminates (57P01 on restart, failover or `drop database ... with (force)`). A bare `pg.Pool` without an `error` listener crashes the process.
- The API refuses to start unless `TOKEN_ENCRYPTION_KEY` is base64 of exactly 32 bytes (#17). docker-compose ships a dev-only default; self-hosters must override it (`openssl rand -base64 32`).
- Agent tokens (#191) are HMAC-hashed with `SESSION_SECRET`; rotating `SESSION_SECRET` invalidates all of them.
- `agent_token_lookup` (#191) is a security-definer function like `session_lookup`: it works only while its owner bypasses RLS, until hosting gate #30 gives it its own owner role.
- `POST /mcp` (#192) is a public route for the session middleware: it authenticates only with an agent-token bearer. A request whose `Origin` header differs from the origin of `PUBLIC_URL` gets 403; `PUBLIC_URL` is empty by default, so every browser-origin request is 403 until it is set.
- `import_purge_expired()` (#294) is a security-definer function like `evidence_delete_for_record`: its owner must bypass RLS (forced RLS); it checks `rolsuper or rolbypassrls` and raises 42501 otherwise. Hosting gate #30 must keep that owner able to bypass RLS.
- `list_hubspot_sync_workspaces()` (#299) works only while its owner bypasses RLS, like `list_held_workspaces()` (hosting gate #30).
- HubSpot search returns at most 10,000 results per query and 100 per page; the sync pages by a `(modified date, hs_object_id)` cursor, never by offset (#299).
- HubSpot ids are numeric strings: compare and sort them as numbers. A text compare (`"9" > "10"`) stalled the sync cursor (#355).
- Migration numbers must be above the latest on main when a branch is rebased or updated; parallel builds took the same number on #336, #355 and #358 and had to renumber.
- A Docker build once cached an `npm ci` layer without `@rolldown/binding-linux-x64-musl` (npm optional-dependency bug, npm/cli#4828), so `vite build` failed with "Cannot find native binding"; `docker compose build --no-cache` fixed it (e2e harness, ADR-0016).
