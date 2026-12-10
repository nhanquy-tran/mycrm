export type HubspotType = "contacts" | "companies" | "deals";
export const HUBSPOT_TYPES: HubspotType[] = ["contacts", "companies", "deals"];

export type HubspotItem = { id: string; modifiedMs: number; props: Record<string, string | null> };
export type HubspotCursor = { ms: number; id: string };
export type PageRequest =
  | { kind: "search"; type: HubspotType; cursor: HubspotCursor | null; lookback: boolean }
  | { kind: "archived"; type: HubspotType; after: string | null };
export type PageResult = { ok: true; items: HubspotItem[]; more: boolean; after: string | null } | { ok: false; reason: "unauthorized" | "rate_limited" | "unavailable" };
export type FetchDeps = { fetch: typeof fetch; sleep?: (ms: number) => Promise<void> };

const BASE = "https://api.hubapi.com";
const PAGE_SIZE = 100;
const TIMEOUT_MS = 10_000;
const LOOKBACK_MS = 5 * 60_000;
const MAX_TRIES = 3;
const MAX_WAIT_S = 10;

export const MODIFIED: Record<HubspotType, string> = { contacts: "lastmodifieddate", companies: "hs_lastmodifieddate", deals: "hs_lastmodifieddate" };
const PROPERTIES: Record<HubspotType, string[]> = {
  contacts: ["firstname", "lastname", "email", "phone", "jobtitle"],
  companies: ["name", "domain"],
  deals: ["dealname", "amount"],
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function searchBody(req: Extract<PageRequest, { kind: "search" }>): unknown {
  const modified = MODIFIED[req.type];
  const filter = (propertyName: string, operator: string, value: string) => ({ propertyName, operator, value });
  let filterGroups: { filters: unknown[] }[] = [];
  if (req.cursor && req.lookback) filterGroups = [{ filters: [filter(modified, "GTE", String(req.cursor.ms - LOOKBACK_MS))] }];
  else if (req.cursor)
    filterGroups = [
      { filters: [filter(modified, "GT", String(req.cursor.ms))] },
      { filters: [filter(modified, "EQ", String(req.cursor.ms)), filter("hs_object_id", "GT", req.cursor.id)] },
    ];
  return {
    filterGroups,
    sorts: [
      { propertyName: modified, direction: "ASCENDING" },
      { propertyName: "hs_object_id", direction: "ASCENDING" },
    ],
    properties: [...PROPERTIES[req.type], modified],
    limit: PAGE_SIZE,
  };
}

function parseItems(type: HubspotType, results: unknown[]): HubspotItem[] | null {
  const items: HubspotItem[] = [];
  for (const r of results) {
    const o = r as { id?: unknown; properties?: Record<string, unknown>; updatedAt?: unknown } | null;
    if (!o || typeof o.id !== "string" || o.id === "" || typeof o.properties !== "object" || o.properties === null) return null;
    const stamp = o.properties[MODIFIED[type]] ?? o.updatedAt;
    const ms = typeof stamp === "string" || typeof stamp === "number" ? (/^\d+$/.test(String(stamp)) ? Number(stamp) : Date.parse(String(stamp))) : NaN;
    if (!Number.isFinite(ms)) return null;
    const props: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(o.properties)) props[k] = typeof v === "string" ? v : null;
    items.push({ id: o.id, modifiedMs: ms, props });
  }
  return items;
}

const retryAfterMs = (res: Response): number => {
  const seconds = Number(res.headers.get("retry-after"));
  return Math.min(Number.isFinite(seconds) && seconds > 0 ? seconds : 1, MAX_WAIT_S) * 1000;
};

/** The one HubSpot read call: a search (POST, read only) or an archived listing (GET). The token only goes in the bearer header. */
export async function fetchHubspotPage(deps: FetchDeps, token: string, req: PageRequest): Promise<PageResult> {
  const sleep = deps.sleep ?? defaultSleep;
  const url =
    req.kind === "search"
      ? `${BASE}/crm/v3/objects/${req.type}/search`
      : `${BASE}/crm/v3/objects/${req.type}?archived=true&limit=${PAGE_SIZE}${req.after ? `&after=${encodeURIComponent(req.after)}` : ""}`;
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: "application/json" };
  if (req.kind === "search") headers["content-type"] = "application/json";

  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    let res: Response;
    try {
      res = await deps.fetch(url, {
        method: req.kind === "search" ? "POST" : "GET",
        headers,
        ...(req.kind === "search" ? { body: JSON.stringify(searchBody(req)) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { ok: false, reason: "unavailable" };
    }
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "unauthorized" };
    if (res.status === 429) {
      if (attempt === MAX_TRIES) return { ok: false, reason: "rate_limited" };
      await sleep(retryAfterMs(res));
      continue;
    }
    if (!res.ok) return { ok: false, reason: "unavailable" };
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { ok: false, reason: "unavailable" };
    }
    const o = body as { results?: unknown; paging?: { next?: { after?: unknown } } } | null;
    if (!o || !Array.isArray(o.results)) return { ok: false, reason: "unavailable" };
    const items = parseItems(req.type, o.results);
    if (!items) return { ok: false, reason: "unavailable" };
    const next = o.paging?.next?.after;
    const after = typeof next === "string" && next !== "" ? next : null;
    return { ok: true, items, more: after !== null, after };
  }
  return { ok: false, reason: "unavailable" };
}
