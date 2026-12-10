## 1. API (`apps/api/src/capabilities/import/`)
- [ ] 1.1 `readHubspotSyncStatus` and `GET /import/hubspot-sync` in `routes.ts` (admin only); export from `index.ts`

## 2. Web
- [ ] 2.1 `apps/web/src/hubspotApi.ts`: `createHubspotApi` (status, syncStatus, connect, disconnect), message map, runtime shape checks
- [ ] 2.2 `apps/web/src/HubspotPage.tsx`: connect form, status view, paused state with reconnect form, disconnect confirmation
- [ ] 2.3 `Root.tsx`: route `/settings/hubspot` and a `hubspot` prop; `WorkspaceHeader.tsx`: HubSpot link for admins

## 3. Tests (named in the spec)
- [ ] 3.1 `apps/api/src/capabilities/import/hubspot-sync-status.db.test.ts` (IMP-79, IMP-80)
- [ ] 3.2 `apps/web/src/hubspotApi.test.ts` (IMP-81)
- [ ] 3.3 `apps/web/src/HubspotPage.test.tsx` (IMP-82 to IMP-88)
