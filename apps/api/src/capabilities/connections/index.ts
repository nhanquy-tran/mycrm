export type { Who, StoredConnection, ConnectionStore, ConnectionDeps } from "./types";
export { connectionRoutes } from "./routes";
export { activeConnection, readRefreshToken, listSyncTargets, lockMailbox } from "./store";
export { readHubspotToken, listHubspotConnections, setHubspotConnectionStatus } from "./hubspot";
export type { HubspotConnectionRef } from "./hubspot";
export { connectionHasScope, GMAIL_SEND_SCOPE } from "./scope";
export type { SyncTargetRow } from "./store";
