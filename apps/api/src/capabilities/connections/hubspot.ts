import { Hono } from "hono";
import type pg from "pg";
import { decryptSecret, encryptSecret } from "@mycrm/shared/secrets";
import { requireRole, withAppRole, withWorkspace, type SessionContext } from "../workspaces";
import type { ConnectionDeps } from "./types";

const INFO_URL = "https://api.hubapi.com/oauth/v2/private-apps/get/access-token-info";
const TIMEOUT_MS = 5_000;
const VIEW_COLUMNS = "hub_id, scopes, status, connected_at";

const aad = (workspaceId: string) => `hubspot-token:${workspaceId}`;
const isWriteScope = (s: string) => s.endsWith(".write") || s === "crm.import";

export type HubspotClient = { tokenInfo(token: string): Promise<Response> };

export function createHubspotClient(fetchImpl: typeof fetch = fetch): HubspotClient {
  return {
    tokenInfo: (token) =>
      fetchImpl(INFO_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tokenKey: token }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
  };
}

export type TokenCheck =
  | { ok: true; hubId: string; scopes: string[] }
  | { ok: false; error: "hubspot_invalid_token" | "hubspot_write_scope" | "hubspot_unavailable" };

export async function verifyHubspotToken(client: HubspotClient, token: string): Promise<TokenCheck> {
  let res: Response;
  try {
    res = await client.tokenInfo(token);
  } catch {
    return { ok: false, error: "hubspot_unavailable" };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, error: "hubspot_invalid_token" };
  if (!res.ok) return { ok: false, error: "hubspot_unavailable" };
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { ok: false, error: "hubspot_unavailable" };
  }
  const o = (data ?? {}) as { hubId?: unknown; scopes?: unknown };
  const idOk = typeof o.hubId === "number" || (typeof o.hubId === "string" && o.hubId !== "");
  if (!idOk || !Array.isArray(o.scopes) || !o.scopes.every((s) => typeof s === "string")) {
    return { ok: false, error: "hubspot_unavailable" };
  }
  const scopes = o.scopes as string[];
  if (scopes.some(isWriteScope)) return { ok: false, error: "hubspot_write_scope" };
  if (!scopes.some((s) => s.endsWith(".read"))) return { ok: false, error: "hubspot_invalid_token" };
  return { ok: true, hubId: String(o.hubId), scopes };
}

type ViewRow = { hub_id: string; scopes: string[]; status: "active" | "error"; connected_at: Date };
const toView = (r: ViewRow) => ({
  connected: true,
  hubId: r.hub_id,
  scopes: r.scopes,
  status: r.status,
  connectedAt: r.connected_at.toISOString(),
});

export function hubspotRoutes(deps: ConnectionDeps) {
  const app = new Hono<{ Variables: { session: SessionContext } }>();
  const hubspot = createHubspotClient(deps.hubspot?.fetch);

  app.put("/connections/hubspot", requireRole("admin"), async (c) => {
    const s = c.get("session");
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_body" }, 400);
    }
    const raw = (body as { token?: unknown } | null)?.token;
    const token = typeof raw === "string" ? raw.trim() : "";
    if (token.length < 1 || token.length > 512 || /\s/.test(token)) return c.json({ error: "invalid_body" }, 400);

    const check = await verifyHubspotToken(hubspot, token);
    if (!check.ok) return c.json({ error: check.error }, check.error === "hubspot_unavailable" ? 503 : 400);

    const clearSyncPause = deps.hubspot?.clearSyncPause;
    if (!clearSyncPause) return c.json({ error: "unavailable" }, 503);
    try {
      const ciphertext = encryptSecret(deps.encryptionKey, token, aad(s.workspaceId));
      const r = await withWorkspace(
        deps.pool,
        s.workspaceId,
        async (client) => {
          const saved = await client.query<ViewRow>(
            `insert into hubspot_connections (workspace_id, hub_id, scopes, token_ciphertext, connected_by)
             values ($1, $2, $3, $4, $5)
             on conflict (workspace_id) do update
               set hub_id = excluded.hub_id, scopes = excluded.scopes,
                   token_ciphertext = excluded.token_ciphertext, status = 'active',
                   connected_by = excluded.connected_by, connected_at = now(), updated_at = now()
             returning ${VIEW_COLUMNS}`,
            [s.workspaceId, check.hubId, check.scopes, ciphertext, s.userId],
          );
          await client.query("set local lock_timeout = '5s'");
          await clearSyncPause(client, s.workspaceId);
          return saved;
        },
        { kind: "person", id: s.userId },
      );
      const row = r.rows[0];
      if (!row) return c.json({ error: "unavailable" }, 503);
      return c.json(toView({ ...row, hub_id: check.hubId, scopes: check.scopes }));
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.get("/connections/hubspot", async (c) => {
    const s = c.get("session");
    try {
      const r = await withWorkspace(
        deps.pool,
        s.workspaceId,
        (client) => client.query<ViewRow>(`select ${VIEW_COLUMNS} from hubspot_connections where workspace_id = $1`, [s.workspaceId]),
        { kind: "person", id: s.userId },
      );
      const row = r.rows[0];
      return c.json(row ? toView(row) : { connected: false });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.delete("/connections/hubspot", requireRole("admin"), async (c) => {
    if (c.req.query("confirm") !== "true") return c.json({ error: "confirmation_required" }, 400);
    const s = c.get("session");
    try {
      const r = await withWorkspace(
        deps.pool,
        s.workspaceId,
        (client) => client.query("delete from hubspot_connections where workspace_id = $1", [s.workspaceId]),
        { kind: "person", id: s.userId },
      );
      if ((r.rowCount ?? 0) === 0) return c.json({ error: "not_connected" }, 404);
      return c.json({ disconnected: true, revokedAtProvider: false });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}

export async function readHubspotToken(deps: { pool: pg.Pool; encryptionKey: Buffer }, workspaceId: string): Promise<string> {
  const outcome = await withWorkspace(
    deps.pool,
    workspaceId,
    async (c) => {
      const r = await c.query<{ token_ciphertext: string }>(
        "select token_ciphertext from hubspot_connections where workspace_id = $1",
        [workspaceId],
      );
      const stored = r.rows[0]?.token_ciphertext;
      if (stored === undefined) return { kind: "missing" as const };
      try {
        return { kind: "ok" as const, token: decryptSecret(deps.encryptionKey, stored, aad(workspaceId)) };
      } catch {
        await c.query("update hubspot_connections set status = 'error', updated_at = now() where workspace_id = $1", [workspaceId]);
        return { kind: "undecryptable" as const };
      }
    },
    { kind: "system", id: null },
  );
  if (outcome.kind === "ok") return outcome.token;
  throw new Error(outcome.kind === "missing" ? "no hubspot connection" : "hubspot token cannot be decrypted");
}

export type HubspotConnectionRef = { workspaceId: string; connectedBy: string | null };

// the list function sees every workspace; the connection row is then read under that workspace's own RLS
export async function listHubspotConnections(pool: pg.Pool): Promise<HubspotConnectionRef[]> {
  const listed = await withAppRole(pool, (c) => c.query<{ id: string }>("select public.list_hubspot_sync_workspaces() as id"), { kind: "system", id: null });
  const out: HubspotConnectionRef[] = [];
  for (const { id } of listed.rows) {
    const r = await withWorkspace(
      pool,
      id,
      (c) => c.query<{ connected_by: string | null }>("select connected_by from hubspot_connections where workspace_id = $1 and status = 'active'", [id]),
      { kind: "system", id: null },
    );
    if (r.rows[0]) out.push({ workspaceId: id, connectedBy: r.rows[0].connected_by });
  }
  return out;
}

export async function setHubspotConnectionStatus(pool: pg.Pool, workspaceId: string, status: "active" | "error"): Promise<void> {
  await withWorkspace(
    pool,
    workspaceId,
    (c) => c.query("update hubspot_connections set status = $2, updated_at = now() where workspace_id = $1", [workspaceId, status]),
    { kind: "system", id: null },
  );
}
