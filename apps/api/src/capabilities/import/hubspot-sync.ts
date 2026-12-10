import type pg from "pg";
import { admit } from "../decisions";
import { listHubspotConnections, readHubspotToken, setHubspotConnectionStatus, type HubspotConnectionRef } from "../connections";
import { personEditedFields } from "../evidence";
import { upsertSyncedRecords, type SyncItemInput } from "../records";
import { withWorkspace } from "../workspaces";
import { fetchHubspotPage, HUBSPOT_TYPES, type HubspotCursor, type HubspotItem, type HubspotType } from "./hubspot-fetch";

export type HubspotSyncDeps = {
  pool: pg.Pool;
  encryptionKey: Buffer;
  fetch: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  report?: (line: string) => void;
};

type ErrorCode = "owner_missing" | "hubspot_unavailable" | "db_failed" | "not_admitted";
type TypeOutcome = "done" | "stop_type" | "stop_workspace";

const MAX_PAGES = 5;
const SYSTEM = { kind: "system", id: null } as const;

const MAPPING: Record<HubspotType, Record<string, string>> = {
  contacts: { firstname: "first_name", lastname: "last_name", email: "email", phone: "phone", jobtitle: "title" },
  companies: { name: "name", domain: "domain" },
  deals: { dealname: "name", amount: "amount" },
};

const mapProps = (type: HubspotType, props: Record<string, string | null>): Record<string, string | null> => {
  const out: Record<string, string | null> = {};
  for (const [from, to] of Object.entries(MAPPING[type])) out[to] = props[from] ?? null;
  return out;
};

type StateRow = { ms: string | null; id: string | null; caught_up: boolean; archived_after: string | null };

const STATE_COLUMNS = "round(extract(epoch from cursor_modified) * 1000)::bigint::text as ms, cursor_id as id, caught_up, archived_after";
const toCursor = (r: StateRow | undefined): HubspotCursor | null => (r && r.ms !== null && r.id !== null ? { ms: Number(r.ms), id: r.id } : null);
const sameCursor = (a: HubspotCursor | null, b: HubspotCursor | null) => (a === null || b === null ? a === b : a.ms === b.ms && a.id === b.id);
// HubSpot orders hs_object_id numerically, so "99" comes before "100"
const idAfter = (a: string, b: string) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? BigInt(a) > BigInt(b) : a > b);
export const after = (a: HubspotCursor, b: HubspotCursor | null) => b === null || a.ms > b.ms || (a.ms === b.ms && idAfter(a.id, b.id));

async function ensureState(pool: pg.Pool, workspaceId: string): Promise<void> {
  await withWorkspace(
    pool,
    workspaceId,
    (c) =>
      c.query(
        `insert into hubspot_sync_state (workspace_id, object_type) select $1, t from unnest($2::text[]) t on conflict (workspace_id, object_type) do nothing`,
        [workspaceId, HUBSPOT_TYPES],
      ),
    SYSTEM,
  );
}

async function setError(deps: HubspotSyncDeps, workspaceId: string, types: HubspotType[], code: ErrorCode): Promise<void> {
  deps.report?.(`hubspot_sync ${code} workspace=${workspaceId} type=${types.join(",")}`);
  try {
    await withWorkspace(
      deps.pool,
      workspaceId,
      (c) => c.query("update hubspot_sync_state set last_error = $3, updated_at = now() where workspace_id = $1 and object_type = any($2::text[])", [workspaceId, types, code]),
      SYSTEM,
    );
  } catch {
    // the error is already reported; a failing marker must not stop the tick
  }
}

const readState = (deps: HubspotSyncDeps, workspaceId: string, type: HubspotType) =>
  withWorkspace(
    deps.pool,
    workspaceId,
    async (c) => (await c.query<StateRow>(`select ${STATE_COLUMNS} from hubspot_sync_state where workspace_id = $1 and object_type = $2`, [workspaceId, type])).rows[0],
    SYSTEM,
  );

type Link = { record_id: string; archived_at: Date | null; record_deleted_at: Date | null };

type PageWrite = { kind: "stale" } | { kind: "not_admitted" } | { kind: "written"; skipped: number };

async function writePage(
  deps: HubspotSyncDeps,
  conn: HubspotConnectionRef,
  type: HubspotType,
  used: HubspotCursor | null,
  items: HubspotItem[],
  more: boolean,
): Promise<PageWrite> {
  const { workspaceId } = conn;
  return withWorkspace(
    deps.pool,
    workspaceId,
    async (client) => {
      await client.query(
        "insert into hubspot_sync_state (workspace_id, object_type) values ($1, $2) on conflict (workspace_id, object_type) do nothing",
        [workspaceId, type],
      );
      const locked = await client.query<StateRow>(
        `select ${STATE_COLUMNS} from hubspot_sync_state where workspace_id = $1 and object_type = $2 for update`,
        [workspaceId, type],
      );
      const current = toCursor(locked.rows[0]);
      if (!sameCursor(current, used)) return { kind: "stale" };

      const ids = items.map((i) => i.id);
      const found = await client.query<Link & { hubspot_id: string }>(
        "select hubspot_id, record_id, archived_at, record_deleted_at from hubspot_links where workspace_id = $1 and object_type = $2 and hubspot_id = any($3::text[])",
        [workspaceId, type, ids],
      );
      const links = new Map(found.rows.map((r) => [r.hubspot_id, r]));

      const todo = items.filter((i) => !links.get(i.id)?.record_deleted_at);
      const actor = { kind: "person", id: String(conn.connectedBy) } as const;
      const classes = [
        ...(todo.some((i) => !links.has(i.id)) ? ["record_create"] : []),
        ...(todo.some((i) => links.has(i.id)) ? ["internal_write"] : []),
      ];
      for (const actionClass of classes) {
        const admission = await admit(client, { workspaceId, actor, actionClass });
        if (admission.decision !== "run") return { kind: "not_admitted" };
      }

      const inputs: SyncItemInput[] = todo.map((i) => ({ key: i.id, recordId: links.get(i.id)?.record_id ?? null, values: mapProps(type, i.props) }));
      const results = await upsertSyncedRecords(client, type, inputs, {
        personEdited: (table, recordIds) => personEditedFields(client, table, recordIds),
        choose: async (matches) => {
          const only = matches.length === 1 ? matches[0] : undefined;
          if (!only) return null;
          const taken = await client.query("select 1 from hubspot_links where workspace_id = $1 and object_type = $2 and record_id = $3 limit 1", [workspaceId, type, only]);
          return taken.rows.length === 0 ? only : null;
        },
        link: async (key, recordId) => {
          const linked = await client.query(
            "insert into hubspot_links (workspace_id, object_type, hubspot_id, record_id) values ($1, $2, $3, $4) on conflict (workspace_id, object_type, hubspot_id) do nothing",
            [workspaceId, type, key, recordId],
          );
          if (linked.rowCount !== 1) throw new Error("hubspot link not written");
        },
      });

      let skipped = 0;
      const gone: string[] = [];
      const restored: string[] = [];
      for (const r of results) {
        const link = links.get(r.key);
        if (r.error === "record_missing") gone.push(r.key);
        if (r.error) skipped++;
        else if (link?.archived_at) restored.push(r.key);
      }
      if (gone.length + restored.length > 0) {
        await client.query(
          `update hubspot_links set record_deleted_at = case when hubspot_id = any($3::text[]) then now() else record_deleted_at end,
                                    archived_at = case when hubspot_id = any($4::text[]) then null else archived_at end, updated_at = now()
            where workspace_id = $1 and object_type = $2 and hubspot_id = any($5::text[])`,
          [workspaceId, type, gone, restored, [...gone, ...restored]],
        );
      }

      const last = items[items.length - 1];
      const next = last && after({ ms: last.modifiedMs, id: last.id }, current) ? { ms: last.modifiedMs, id: last.id } : current;
      await client.query(
        `update hubspot_sync_state set cursor_modified = case when $3::text is null then null else to_timestamp($3::numeric / 1000) end, cursor_id = $4,
                caught_up = $5, skipped = skipped + $6, last_error = null, last_synced_at = now(), updated_at = now()
          where workspace_id = $1 and object_type = $2`,
        [workspaceId, type, next ? String(next.ms) : null, next?.id ?? null, !more, skipped],
      );
      return { kind: "written", skipped };
    },
    { kind: "person", id: String(conn.connectedBy) },
  );
}

async function syncSearch(deps: HubspotSyncDeps, conn: HubspotConnectionRef, token: string, type: HubspotType): Promise<TypeOutcome> {
  const { workspaceId } = conn;
  for (let page = 0; page < MAX_PAGES; page++) {
    const state = await readState(deps, workspaceId, type);
    const cursor = toCursor(state);
    const result = await fetchHubspotPage(deps, token, { kind: "search", type, cursor, lookback: Boolean(state?.caught_up) });
    if (!result.ok) return outcomeOf(deps, conn, type, result.reason);
    let write: PageWrite;
    try {
      write = await writePage(deps, conn, type, cursor, result.items, result.more);
    } catch {
      await setError(deps, workspaceId, [type], "db_failed");
      return "stop_type";
    }
    if (write.kind === "not_admitted") {
      await setError(deps, workspaceId, [type], "not_admitted");
      return "stop_type";
    }
    if (write.kind === "written" && !result.more) return "done";
  }
  return "done";
}

async function outcomeOf(deps: HubspotSyncDeps, conn: HubspotConnectionRef, type: HubspotType, reason: "unauthorized" | "rate_limited" | "unavailable"): Promise<TypeOutcome> {
  if (reason === "rate_limited") return "stop_type";
  if (reason === "unauthorized") {
    try {
      await setHubspotConnectionStatus(deps.pool, conn.workspaceId, "error");
    } catch {
      // the workspace still stops for this tick
    }
    return "stop_workspace";
  }
  await setError(deps, conn.workspaceId, [type], "hubspot_unavailable");
  return "stop_workspace";
}

async function syncArchived(deps: HubspotSyncDeps, conn: HubspotConnectionRef, token: string, type: HubspotType): Promise<TypeOutcome> {
  const { workspaceId } = conn;
  for (let page = 0; page < MAX_PAGES; page++) {
    const state = await readState(deps, workspaceId, type);
    const result = await fetchHubspotPage(deps, token, { kind: "archived", type, after: state?.archived_after ?? null });
    if (!result.ok) return outcomeOf(deps, conn, type, result.reason);
    try {
      await withWorkspace(
        deps.pool,
        workspaceId,
        async (client) => {
          await client.query("select 1 from hubspot_sync_state where workspace_id = $1 and object_type = $2 for update", [workspaceId, type]);
          if (result.items.length > 0) {
            await client.query(
              "update hubspot_links set archived_at = now(), updated_at = now() where workspace_id = $1 and object_type = $2 and hubspot_id = any($3::text[]) and archived_at is null",
              [workspaceId, type, result.items.map((i) => i.id)],
            );
          }
          await client.query("update hubspot_sync_state set archived_after = $3, updated_at = now() where workspace_id = $1 and object_type = $2", [workspaceId, type, result.after]);
        },
        SYSTEM,
      );
    } catch {
      await setError(deps, workspaceId, [type], "db_failed");
      return "stop_type";
    }
    if (!result.more) return "done";
  }
  return "done";
}

async function ownerIsAdmin(pool: pg.Pool, conn: HubspotConnectionRef): Promise<boolean> {
  if (!conn.connectedBy) return false;
  const userId = conn.connectedBy;
  const r = await withWorkspace(
    pool,
    conn.workspaceId,
    (c) => c.query("select 1 from workspace_members where workspace_id = $1 and user_id = $2 and role = 'admin'", [conn.workspaceId, userId]),
    SYSTEM,
  );
  return r.rows.length > 0;
}

export async function syncHubspotWorkspace(deps: HubspotSyncDeps, conn: HubspotConnectionRef): Promise<void> {
  await ensureState(deps.pool, conn.workspaceId);
  if (!(await ownerIsAdmin(deps.pool, conn))) {
    await setError(deps, conn.workspaceId, HUBSPOT_TYPES, "owner_missing");
    return;
  }
  const token = await readHubspotToken(deps, conn.workspaceId);
  for (const type of HUBSPOT_TYPES) {
    for (const run of [syncSearch, syncArchived]) {
      const outcome = await run(deps, conn, token, type);
      if (outcome === "stop_workspace") return;
      if (outcome === "stop_type") break;
    }
  }
}

export async function runHubspotSyncTick(deps: HubspotSyncDeps): Promise<void> {
  let connections: HubspotConnectionRef[];
  try {
    connections = await listHubspotConnections(deps.pool);
  } catch {
    deps.report?.("hubspot_sync list_failed");
    return;
  }
  for (const conn of connections) {
    try {
      await syncHubspotWorkspace(deps, conn);
    } catch {
      deps.report?.(`hubspot_sync db_failed workspace=${conn.workspaceId}`);
    }
  }
}
