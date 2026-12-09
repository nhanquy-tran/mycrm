# Design: connections settings page

## Decisions a builder could get wrong

- **Built only after #101 is merged.** `GET /api/connections` (list) and `GET /api/connections/google/start` (302 to Google) are on main. `GET /api/connections/google/impact` (`{ accountEmail, calendarEvents, heldMail, syncCursors, shared }`) and `DELETE /api/connections/google?confirm=true` (200 `{ revoked, purged }`, 503 when the purge fails, 400 `confirmation_required` without `confirm=true`, CAP-44) come from change `us-0304-disconnect-purge` (#101); today's `routes.ts` has no impact route and its DELETE ignores `confirm` and answers only `{ revoked }`. `Depends on: #101` is the gate. The builder MUST NOT add or change these routes; if `apps/api/src/capabilities/connections/routes.ts` does not serve `/connections/google/impact`, stop and report that #101 is not merged. The page tests stub `fetch`, so they would pass without the real routes. `confirm=true` is sent only from the dialog's Confirm button, after the impact loaded.
- **No backfill state.** The page shows connections only, not sync or backfill progress, so it does not depend on the backfill issue (#77).
- **Connect is a full page navigation** (`navigate("/api/connections/google/start")`), not fetch: it is a redirect chain through Google. The result returns as `?connected=google` or `?error=<code>`.
- **Banner texts by code:** `cancelled` (the member cancelled at Google; nothing was connected), `invalid_request`, `missing_scope` (both read-only permissions are needed), `provider_error`, `unavailable`; any other code gets a generic message. The code is never rendered raw.
- **Dialog names what is deleted:** calendar events, held mail and sync cursors with counts and the account email. When `shared` is true it says another member still uses this mailbox, so no synced data is deleted; Confirm stays (the connection is still removed).
- **Disconnect result.** Success: dialog closes, row disappears, a status line shows the purged counts, and when `revoked` is false it adds that Google access could not be revoked automatically. 404 `not_connected`: treated as already disconnected, the list reloads.
- **Errors fail closed, nothing assumed deleted:** impact failure: error, no Confirm. Delete 503, 400 or other failure: dialog stays open with the error and Retry, row stays. 401 from any call: `navigate("/sign-in")`. Confirm is disabled in flight, so a double click sends one DELETE.
- **Any role** can use the page (connections are per user). The view type has no token or ciphertext.
- **Order:** only `apps/web` files, additive edits to `Root.tsx` and `WorkspaceHeader.tsx`; no order issue with other open changes.

## Wiring

- Forms: Connect button navigates to `/api/connections/google/start`; on return the page shows a success or error banner from the query. Disconnect opens the dialog, which loads the impact; Confirm calls `DELETE /api/connections/google?confirm=true`, success shows the result line and refreshes the list, failure shows the error in the dialog; Cancel closes it with no request.
- Navigation: `Root` serves `/settings/connections`; `WorkspaceHeader` links "Connections" for every role; the API callback already redirects there. Styles use `.page`, `.table`, `.button`, `.alert`, `.muted` plus small `.dialog` and `.banner` classes in `styles.css`.

## Data model

None. No tables or stored data; the page only calls the API.

## Contracts

None changed here. The impact route and the `{ revoked, purged }` delete answer are added by #101 (CAP-44), which must be merged first. Uses `MailboxConnectionView` from `@mycrm/shared`; impact and delete bodies are typed in `api.ts`.

## Failure modes

List, impact and delete can each fail (non-2xx, network error, malformed body); each shows a message, never a stale success.

## Alternatives

A browser `confirm()` was rejected: it cannot name the counts the API returns.

## ADR impact

Follows ADR-0009 (disconnect removes the credential) and the privacy ADRs (no mail text shown). No new ADR.

## Access

- Read: the member reads their own connections through the API, which filters by session user and workspace (ONB-08).
- Write: only their own disconnect, through the API.
- Filter: done by the API; the page passes no ids.
- Volume: at most one row per provider per user; no aggregation.
- Access columns: none touched.
