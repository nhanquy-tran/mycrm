import { encryptSecret } from "@mycrm/shared/secrets";
import type pg from "pg";
import { afterEach, beforeEach } from "vitest";
import type { ImportDb } from "./import.kit.test";
import type { HubspotSyncDeps } from "./hubspot-sync";

// one fixed key for every test file: the sync tick reads all workspaces of the shared database, so a file with its own key would flip the other file's connections to "error"
export const KEY = Buffer.alloc(32, 7);
// the sync tick reads every workspace of the shared database, so a test holds the global sweep lock from its first line to its last: another file's tick never sees its live workspaces
export function holdSweepLockPerTest(kit: ImportDb): void {
  let held: pg.PoolClient | undefined;
  beforeEach(async () => {
    held = await kit.pool().connect();
    await held.query("select pg_advisory_lock(hashtext('mycrm-global-sweep'))");
  }, 120_000); // waits while a file that holds the lock for all its tests runs (extract-backfill, firstValue, meetings summary)
  afterEach(async () => {
    if (!held) return;
    await held.query("select pg_advisory_unlock(hashtext('mycrm-global-sweep'))").catch(() => undefined);
    held.release();
    held = undefined;
  });
}

export type ObjType = "contacts" | "companies" | "deals";
export const TYPES: ObjType[] = ["contacts", "companies", "deals"];

// one HubSpot record; `modified` is epoch milliseconds, `props` the properties HubSpot returns
export type Item = { id: string; modified: number; props: Record<string, string | null> };
export type Req = { method: string; path: string; query: URLSearchParams; body: unknown; token: string };
export type Stub = {
  items: Record<ObjType, Item[]>;
  archived: Record<ObjType, Item[]>;
  requests: Req[];
  override?: ((req: Req, n: number) => Response | undefined) | undefined;
};

export const T0 = Date.parse("2026-06-01T10:00:00Z");

export const newStub = (): Stub => ({
  items: { contacts: [], companies: [], deals: [] },
  archived: { contacts: [], companies: [], deals: [] },
  requests: [],
});

// ids have equal length so string and numeric order agree
export const hsId = (n: number) => String(100000 + n);

export const item = (id: string, modified: number, props: Record<string, string | null>): Item => ({ id, modified, props });

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const MODIFIED = new Set(["lastmodifieddate", "hs_lastmodifieddate"]);
const num = (v: unknown): number => (typeof v === "number" ? v : /^\d+$/.test(String(v)) ? Number(v) : Date.parse(String(v)));

type Filter = { propertyName?: string; operator?: string; value?: unknown };

function passes(it: Item, f: Filter): boolean {
  const name = f.propertyName ?? "";
  const a = name === "hs_object_id" ? Number(it.id) : MODIFIED.has(name) ? it.modified : undefined;
  if (a === undefined) return true;
  const b = num(f.value);
  switch (f.operator) {
    case "GT":
      return a > b;
    case "GTE":
      return a >= b;
    case "LT":
      return a < b;
    case "LTE":
      return a <= b;
    case "EQ":
      return a === b;
    default:
      return true;
  }
}

const wire = (it: Item, archived: boolean) => ({
  id: it.id,
  properties: {
    ...it.props,
    hs_object_id: it.id,
    lastmodifieddate: new Date(it.modified).toISOString(),
    hs_lastmodifieddate: new Date(it.modified).toISOString(),
  },
  createdAt: new Date(it.modified).toISOString(),
  updatedAt: new Date(it.modified).toISOString(),
  archived,
});

const byOrder = (a: Item, b: Item) => a.modified - b.modified || Number(a.id) - Number(b.id);

function answer(stub: Stub, req: Req): Response {
  const m = /^\/crm\/v3\/objects\/(contacts|companies|deals)(\/search)?$/.exec(req.path);
  if (!m) return json(404, { message: "not found" });
  const type = m[1] as ObjType;
  if (m[2]) {
    if (req.method !== "POST") return json(405, {});
    const body = (req.body ?? {}) as { filterGroups?: { filters?: Filter[] }[]; limit?: number; after?: string };
    const groups = body.filterGroups ?? [];
    const matching = stub.items[type]
      .filter((it) => groups.length === 0 || groups.some((g) => (g.filters ?? []).every((f) => passes(it, f))))
      .sort(byOrder);
    const limit = Math.min(body.limit ?? 100, 100);
    const offset = Number(body.after ?? 0);
    const page = matching.slice(offset, offset + limit);
    const more = offset + limit < matching.length;
    return json(200, {
      total: matching.length,
      results: page.map((it) => wire(it, false)),
      ...(more ? { paging: { next: { after: String(offset + limit) } } } : {}),
    });
  }
  if (req.method !== "GET" || req.query.get("archived") !== "true") return json(405, {});
  const limit = Math.min(Number(req.query.get("limit") ?? 100), 100);
  const offset = Number(req.query.get("after") ?? 0);
  const all = [...stub.archived[type]].sort(byOrder);
  const more = offset + limit < all.length;
  return json(200, {
    results: all.slice(offset, offset + limit).map((it) => wire(it, true)),
    ...(more ? { paging: { next: { after: String(offset + limit) } } } : {}),
  });
}

// a fetch that serves one stub per bearer token; an unknown token sees an empty HubSpot
export function routeFetch(stubs: Record<string, Stub>): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const token = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /i, "");
    const raw = typeof init?.body === "string" ? init.body : undefined;
    const req: Req = { method: init?.method ?? "GET", path: url.pathname, query: url.searchParams, body: raw ? (JSON.parse(raw) as unknown) : undefined, token };
    const stub = stubs[token];
    if (!stub) return json(200, { total: 0, results: [] });
    stub.requests.push(req);
    return stub.override?.(req, stub.requests.length) ?? answer(stub, req);
  }) as typeof fetch;
}

export const searches = (stub: Stub, type: ObjType) => stub.requests.filter((r) => r.method === "POST" && r.path === `/crm/v3/objects/${type}/search`);

export async function connect(kit: ImportDb, ws: string, admin: string | null, token: string, status: "active" | "error" = "active"): Promise<void> {
  await kit.seed(
    `insert into hubspot_connections (workspace_id, hub_id, scopes, token_ciphertext, status, connected_by)
     values ($1, '123', array['crm.objects.contacts.read'], $2, $3, $4)`,
    [ws, encryptSecret(KEY, token, `hubspot-token:${ws}`), status, admin],
  );
}

export function syncDeps(pool: pg.Pool, stubs: Record<string, Stub>) {
  const logs: string[] = [];
  const sleeps: number[] = [];
  const deps: HubspotSyncDeps = {
    pool,
    encryptionKey: KEY,
    fetch: routeFetch(stubs),
    sleep: async (ms: number) => void sleeps.push(ms),
    report: (line: string) => void logs.push(line),
  };
  return { deps, logs, sleeps };
}

export type StateRow = {
  object_type: ObjType;
  cursor_modified: Date | null;
  cursor_id: string | null;
  skipped: number;
  last_error: string | null;
  caught_up: boolean;
};

export async function stateOf(kit: ImportDb, ws: string, type: ObjType): Promise<StateRow | undefined> {
  const r = await kit
    .pool()
    .query<StateRow>("select object_type, cursor_modified, cursor_id, skipped, last_error, caught_up from hubspot_sync_state where workspace_id = $1 and object_type = $2", [ws, type]);
  return r.rows[0];
}

export const linkCount = (kit: ImportDb, ws: string, type: ObjType) =>
  kit.count("select 1 from hubspot_links where workspace_id = $1 and object_type = $2", [ws, type]);

export async function linkOf(kit: ImportDb, ws: string, type: ObjType, hubspotId: string) {
  const r = await kit
    .pool()
    .query<{ record_id: string; archived_at: Date | null; record_deleted_at: Date | null }>(
      "select record_id, archived_at, record_deleted_at from hubspot_links where workspace_id = $1 and object_type = $2 and hubspot_id = $3",
      [ws, type, hubspotId],
    );
  return r.rows[0];
}

export const linkRecord = async (kit: ImportDb, ws: string, type: ObjType, hubspotId: string, recordId: string): Promise<void> => {
  await kit.seed("insert into hubspot_links (workspace_id, object_type, hubspot_id, record_id) values ($1, $2, $3, $4)", [ws, type, hubspotId, recordId]);
};

// a pool whose connections fail a matching statement with a lock timeout (55P03) while `armed.on` is true
export function lockTimeoutWhen(pool: pg.Pool, armed: { on: boolean }, shouldFail: (text: string, params: string) => boolean): pg.Pool {
  return new Proxy(pool, {
    get(target, prop) {
      if (prop === "connect") {
        return async () => {
          const client = await target.connect();
          const original = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
          const ownQuery = Object.getOwnPropertyDescriptor(client, "query");
          const release = client.release.bind(client) as (err?: Error | boolean) => void;
          Object.assign(client, {
            release: (err?: Error | boolean) => {
              if (ownQuery) Object.defineProperty(client, "query", ownQuery);
              else Reflect.deleteProperty(client, "query");
              release(err);
            },
            query: (...args: unknown[]) => {
              const first = args[0];
              const text = typeof first === "string" ? first : ((first as { text?: string } | undefined)?.text ?? "");
              const params = JSON.stringify(args[1] ?? (first as { values?: unknown } | undefined)?.values ?? []);
              if (armed.on && shouldFail(text, params)) return Promise.reject(Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" }));
              return original(...args);
            },
          });
          return client;
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
