# Notes: us-1602-hubspot-page

## Docs to update (after merge; builds cannot edit `docs/`)
- Feature map: the completion review marks the F-16 HubSpot item built when #300 is merged (no edit in this PR).

## Scope note
The issue lists `apps/web/src` only. The sync state had no read route (#299 deferred it to this page), so this change adds one read-only route in `import`.

## Summary
- API: `readHubspotSyncStatus` (`import/hubspot-status.ts`, exported from the index) and admin-only `GET /import/hubspot-sync` (counts in SQL, three entries in fixed order, 503 `unavailable` on failure, `no-store`). Verified by IMP-79/80 (`hubspot-sync-status.db.test.ts`, run against the real database).
- Web: `createHubspotApi` (IMP-81), `HubspotPage` (IMP-83..88), route `/settings/hubspot` in `Root` and admin-only "HubSpot" nav link (IMP-82). All verified by the named tests, which pass.
- First connect uses the PUT answer and then reads sync status; a reconnect while paused reloads both reads.
- `npm run check` and `npm run build` pass. `pack-gates.sh` was not run (the shell tool required approval for it).
