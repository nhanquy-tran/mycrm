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

const MESSAGES: Record<string, string> = {
  invalid_body: "That token was not accepted as written. Paste the private app token again.",
  hubspot_invalid_token: "HubSpot rejected that token. Check it and try again.",
  hubspot_write_scope: "That token can change data in HubSpot. A read-only token is needed.",
  hubspot_unavailable: "HubSpot did not answer. Try again in a moment.",
  unauthenticated: "Your session has ended. Sign in again.",
  forbidden: "Only admins can manage the HubSpot connection.",
  not_connected: "HubSpot is not connected.",
  confirmation_required: "Confirm before disconnecting HubSpot.",
  unavailable: "HubSpot settings are unavailable right now. Try again.",
  network: "We could not reach mycrm. Try again.",
  malformed: "The answer from mycrm was not understood. Try again.",
  unknown: "Something went wrong. Try again.",
};

const STATUS_CODES: Record<number, string> = { 400: "invalid_body", 401: "unauthenticated", 403: "forbidden", 404: "not_connected", 503: "unavailable" };

const failure = (code: string): { kind: "error"; code: string; message: string } => ({
  kind: "error",
  code,
  message: MESSAGES[code] ?? MESSAGES.unknown ?? "",
});

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isNullableStr = (v: unknown): v is string | null => v === null || isStr(v);
const OBJECTS: readonly string[] = ["contacts", "companies", "deals"];

function isConnected(v: unknown): v is HubspotConnected {
  return (
    isObj(v) &&
    v.connected === true &&
    isStr(v.hubId) &&
    Array.isArray(v.scopes) &&
    v.scopes.every(isStr) &&
    (v.status === "active" || v.status === "error") &&
    isStr(v.connectedAt)
  );
}
const isConnection = (v: unknown): v is HubspotConnection => (isObj(v) && v.connected === false) || isConnected(v);
const isSync = (v: unknown): v is HubspotSyncEntry[] =>
  Array.isArray(v) &&
  v.every(
    (e) =>
      isObj(e) &&
      isStr(e.objectType) &&
      OBJECTS.includes(e.objectType) &&
      isNum(e.linked) &&
      isNum(e.skipped) &&
      isNullableStr(e.lastSyncedAt) &&
      isNullableStr(e.lastError) &&
      isNullableStr(e.updatedAt),
  );
const isGone = (v: unknown): v is HubspotDisconnected => isObj(v) && v.disconnected === true && typeof v.revokedAtProvider === "boolean";

async function call<T>(fetchFn: typeof fetch, path: string, method: string, body: unknown, guard: (v: unknown) => v is T): Promise<HubspotResult<T>> {
  let res: Response;
  try {
    res = await fetchFn(path, {
      method,
      credentials: "include",
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    return failure("network");
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    json = undefined;
  }
  if (res.status === 200) return guard(json) ? { kind: "ok", value: json } : failure("malformed");
  const raw = isObj(json) ? json.error : undefined;
  return failure(isStr(raw) && raw in MESSAGES ? raw : (STATUS_CODES[res.status] ?? "unknown"));
}

export function createHubspotApi(fetchFn: typeof fetch = (...args) => fetch(...args)): HubspotApi {
  return {
    status: async () => {
      const r = await call(fetchFn, "/api/connections/hubspot", "GET", undefined, isConnection);
      return r.kind === "error" && r.code === "not_connected" ? { kind: "ok", value: { connected: false } } : r;
    },
    syncStatus: () => call(fetchFn, "/api/import/hubspot-sync", "GET", undefined, isSync),
    connect: (token) => call(fetchFn, "/api/connections/hubspot", "PUT", { token }, isConnected),
    disconnect: () => call(fetchFn, "/api/connections/hubspot?confirm=true", "DELETE", undefined, isGone),
  };
}
