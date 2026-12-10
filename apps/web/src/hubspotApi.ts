export type HubspotObject = "contacts" | "companies" | "deals";

export type HubspotConnected = {
  connected: true;
  hubId: string;
  scopes: string[];
  status: "active" | "error";
  connectedAt: string;
};
export type HubspotConnection = { connected: false } | HubspotConnected;

export type HubspotSyncEntry = {
  objectType: HubspotObject;
  linked: number;
  skipped: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
};

export type HubspotDisconnected = { disconnected: true; revokedAtProvider: boolean };

export type HubspotResult<T> = { kind: "ok"; value: T } | { kind: "error"; code: string; message: string };

export type HubspotApi = {
  status: () => Promise<HubspotResult<HubspotConnection>>;
  syncStatus: () => Promise<HubspotResult<HubspotSyncEntry[]>>;
  connect: (token: string) => Promise<HubspotResult<HubspotConnected>>;
  disconnect: () => Promise<HubspotResult<HubspotDisconnected>>;
};

export function createHubspotApi(fetchFn: typeof fetch = (...args) => fetch(...args)): HubspotApi {
  void fetchFn;
  throw new Error("not implemented");
}
