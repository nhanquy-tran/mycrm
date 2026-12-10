## Decisions

- **Two reads, one page.** The page loads `GET /api/connections/hubspot` (#298: `connected`, `hubId`, `scopes`, `status`, `connectedAt`; `connected: false` or 404 `not_connected` means not connected) and, only when connected, `GET /api/import/hubspot-sync`. If the second fails the page still shows the connection and says "Sync status is unavailable"; if the first fails it shows only an error, never a connected state it did not receive.
- **Counts pulled** are the number of `hubspot_links` per object type with `archived_at is null and record_deleted_at is null`, aggregated in SQL (`group by object_type`); no new column. `skipped` comes from `hubspot_sync_state`.
- **Sync status route.** `GET /import/hubspot-sync` in `importRoutes`, admin only. Always returns three entries in the order contacts, companies, deals: `{ objectType, linked, skipped, lastSyncedAt, lastError, updatedAt }` (zeros and nulls when no state row). Explicit columns, no `*`; `cache-control: no-store`. A non-admin gets 403 (before any query), no session 401, database failure 503 `unavailable`. It never reads `hubspot_connections` (owner `connections`).
- **Paused** means connection `status === "error"` or an effective `owner_missing`: an object with `lastError === "owner_missing"` whose updatedAt (the `hubspot_sync_state.updated_at` column from #299, which the sync writes whenever it records an error) is not earlier than the connection's `connectedAt`. #348 guarantees both sides: every `last_error` write sets `updated_at = now()`, and a reconnect sets `connected_by` and `connected_at = now()` and clears `owner_missing`. A reconnect sets `connectedAt` later than the old error, so a stale `owner_missing` stops counting as soon as the admin reconnects, with no write by this page and no change to #299; a pause the sync records after the reconnect has a later updatedAt and shows again. The reason shown is the connection's `error` status ("token rejected or unreadable, reconnect") or the `owner_missing` code. Other `lastError` codes (`hubspot_unavailable`, `db_failed`, `not_admitted`) are shown as "last attempt failed, will retry", not paused. Each code has a fixed text; unknown codes get a generic text. Raw server text is never shown.
- **Token handling.** Password input, trimmed on send, cleared after every connect answer (success or failure), held in component state only, never in storage, URL, logs or rendered text. The page never receives the token back.
- **Reconnect.** While paused the page also shows the token form labelled "Reconnect HubSpot" under the paused notice; it calls the same `connect` as the first connect (the PUT upserts the row and sets `active`, #298; #348 makes it also set `connected_by` and `connected_at` and clear `owner_missing`). It is shown for both `error` and `owner_missing`, with the same token handling and answers, and on success reloads both reads.
- **Disconnect** opens a dialog: sync stops, the token is deleted from mycrm, records already imported stay, and the token is still active in HubSpot until the admin deactivates it there (`revokedAtProvider: false` from #298). Confirm calls `DELETE /api/connections/hubspot?confirm=true`; the button is disabled while the call runs.
- **Answers shown** (connect): 400 `invalid_body`, `hubspot_invalid_token`, `hubspot_write_scope` (a read-only token is needed), 401 sign in again, 403, 503 `hubspot_unavailable` / `unavailable`, network: each a fixed message.
- **Non-admins** see "HubSpot settings are for admins" and no request is made; the nav link is hidden.
- **Order against other open changes does not matter:** `us-1601-import-page` also adds one route and one link in `Root` and `WorkspaceHeader`, on different lines; the scheduler serialises the shared files.

## Wiring

Forms: while paused, the same token form is also shown labelled "Reconnect HubSpot" and calls `hubspotApi.connect` (success: reloads connection and sync status, the paused notice goes when the new `connectedAt` is later than the recorded error; failure: the message, notice stays). Token form calls `hubspotApi.connect` (success: connected view with hub id and scopes, token field empty; failure: the message for the code, form stays). "Disconnect" opens the confirmation; "Disconnect HubSpot" calls `disconnect` (success: not-connected view and a notice that the token must be deactivated in HubSpot; failure: message, still shown as connected).
Navigation: nav link "HubSpot" (admins) in `WorkspaceHeader`; route `/settings/hubspot` in `Root` inside `Shell`. Styling uses the classes in `apps/web/src/styles.css` (`.page`, `.table`, `.button`, `.alert`, `.muted`, `.banner`, `.dialog`), the app's design tokens.

## Data model

None. No table, column or migration. Reads `hubspot_sync_state` and `hubspot_links` (owner `import`, the capability the route lives in) as `mycrm_app` under RLS.

## Access

Read: admins only, through the route; `workspace_id = app.workspace_id` RLS on both tables, plus `where workspace_id = $1`.
Write: none.
Filter: `where workspace_id = $1` plus RLS (`withWorkspace`).
Volume: at most three state rows per workspace; links are counted in SQL (`count(*) ... group by object_type`), never returned.
Access columns: none read or changed.

## Contracts

`HubspotSyncStatus` is local to `importRoutes` and `hubspotApi.ts` (checked at runtime in the client; a malformed body is an `error` result). No shared type, device API or extension impact. Uses the #298 shapes unchanged.

## Failure modes

Each call (status, sync status, connect, disconnect) can fail by status or network; the page keeps what is on screen, shows the message and never shows success it did not receive. A failed disconnect leaves the connected view. A database failure on the sync route is 503 and shows "Sync status is unavailable".

## Alternatives

Adding sync fields to the #298 GET: rejected, `connections` must not read `import` tables. Computing counts in the page from records: rejected, unbounded.

## ADR impact

Follows ADR-0009 (the token never reaches the page after connect; the disconnect text says it is not revoked at HubSpot) and ADR-0010. No new or changed ADR.
