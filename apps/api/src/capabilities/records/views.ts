import type { Context, Hono } from "hono";
import type pg from "pg";
import type { SavedViewEntity, SavedViewView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { withWorkspace } from "../workspaces";
import { DEAL_COLUMNS, dealView } from "./deals";
import {
  COMPANY_COLUMNS,
  CONTACT_COLUMNS,
  HttpError,
  UUID,
  asObject,
  companyView,
  contactView,
  createdOrder,
  invalid,
  iso,
  parsePage,
  type Row,
} from "./helpers";

export type TableFilters = { q?: string; companyId?: string; stageId?: string };

type Entity = {
  table: string;
  columns: string;
  view: (r: Row) => unknown;
  search: string[];
  filterColumns: Record<string, string>;
};

const ENTITIES: Record<SavedViewEntity, Entity> = {
  contacts: {
    table: "contacts",
    columns: CONTACT_COLUMNS,
    view: contactView,
    search: ["first_name", "last_name", "email"],
    filterColumns: { companyId: "company_id" },
  },
  companies: { table: "companies", columns: COMPANY_COLUMNS, view: companyView, search: ["name", "domain"], filterColumns: {} },
  deals: {
    table: "deals",
    columns: DEAL_COLUMNS,
    view: dealView,
    search: ["name"],
    filterColumns: { companyId: "company_id", stageId: "stage_id" },
  },
};

const entityOf = (name: unknown): SavedViewEntity | null =>
  typeof name === "string" && Object.hasOwn(ENTITIES, name) ? (name as SavedViewEntity) : null;

export function parseTableFilters(entity: SavedViewEntity, input: Record<string, unknown>): TableFilters {
  const allowed = new Set(["q", ...Object.keys(ENTITIES[entity].filterColumns)]);
  const out: TableFilters = {};
  for (const [key, value] of Object.entries(input)) {
    if (!allowed.has(key) || typeof value !== "string") throw invalid();
    if (key === "q") {
      const q = value.trim();
      if (q.length < 1 || q.length > 100) throw invalid();
      out.q = q;
    } else {
      if (!UUID.test(value)) throw invalid();
      if (key === "companyId") out.companyId = value;
      else out.stageId = value;
    }
  }
  return out;
}

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, "\\$&");

const savedView = (r: Row): SavedViewView => ({
  id: r.id,
  entity: r.entity as SavedViewEntity,
  name: String(r.name),
  filters: r.filters as SavedViewView["filters"],
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

const VIEW_COLUMNS = "id, entity, name, filters, created_at, updated_at, created_at::text as cursor_at";

export function mountViews(app: Hono<AppEnv>, pool: pg.Pool): void {
  const fail = (c: Context<AppEnv>, e: unknown): Response => {
    if (e instanceof HttpError) return c.json({ error: e.code }, e.status);
    const code = (e as { code?: string } | null)?.code;
    if (code === "23505") return c.json({ error: "conflict" }, 409);
    if (code === "23514") return c.json({ error: "invalid_request" }, 400);
    return c.json({ error: "unavailable" }, 503);
  };

  // Views are private to the actor in the database, so every handler (reads too) sets it.
  const asMember = <T>(c: Context<AppEnv>, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> => {
    const s = c.get("session");
    return withWorkspace(pool, s.workspaceId, fn, { kind: "person", id: s.userId });
  };

  const pageOf = (rows: Row[], limit: number) => {
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { page, next: rows.length > limit && last ? createdOrder.encode(last) : null };
  };

  app.get("/records/table/:entity", async (c) => {
    try {
      const entity = entityOf(c.req.param("entity"));
      if (entity === null) throw new HttpError(404, "not_found");
      const spec = ENTITIES[entity];
      const { limit, cursor } = parsePage((k) => c.req.query(k));
      const filters = parseTableFilters(
        entity,
        Object.fromEntries(Object.entries(c.req.query()).filter(([k]) => k !== "limit" && k !== "cursor")),
      );
      const params: unknown[] = [];
      const where: string[] = [];
      for (const [key, column] of Object.entries(spec.filterColumns)) {
        const value = filters[key as "companyId" | "stageId"];
        if (value === undefined) continue;
        params.push(value);
        where.push(`${column} = $${params.length}`);
      }
      if (filters.q !== undefined) {
        params.push(`%${escapeLike(filters.q)}%`);
        where.push(`(${spec.search.map((col) => `${col} ilike $${params.length} escape '\\'`).join(" or ")})`);
      }
      if (cursor !== null) {
        const values = createdOrder.decode(cursor);
        where.push(createdOrder.after(params.length + 1));
        params.push(...values);
      }
      params.push(limit + 1);
      const sql = `select ${spec.columns} from ${spec.table}${where.length ? ` where ${where.join(" and ")}` : ""} order by ${createdOrder.orderBy} limit $${params.length}`;
      const rows = await withWorkspace(pool, c.get("session").workspaceId, async (tx) => (await tx.query<Row>(sql, params)).rows);
      const { page, next } = pageOf(rows, limit);
      return c.json({ rows: page.map(spec.view), next });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/records/views", async (c) => {
    try {
      const { limit, cursor } = parsePage((k) => c.req.query(k));
      const params: unknown[] = [];
      let where = "";
      if (cursor !== null) {
        where = ` where ${createdOrder.after(1)}`;
        params.push(...createdOrder.decode(cursor));
      }
      params.push(limit + 1);
      const sql = `select ${VIEW_COLUMNS} from saved_views${where} order by ${createdOrder.orderBy} limit $${params.length}`;
      const rows = await asMember(c, async (tx) => (await tx.query<Row>(sql, params)).rows);
      const { page, next } = pageOf(rows, limit);
      return c.json({ views: page.map(savedView), next });
    } catch (e) {
      return fail(c, e);
    }
  });

  const readName = (v: unknown): string => {
    if (typeof v !== "string") throw invalid();
    const name = v.trim();
    if (name.length < 1 || name.length > 80) throw invalid();
    return name;
  };
  const readFilters = (v: unknown): Record<string, unknown> => asObject(v);

  app.post("/records/views", async (c) => {
    try {
      const body = asObject(await c.req.json().catch(() => null));
      if (Object.keys(body).some((k) => !["entity", "name", "filters"].includes(k))) throw invalid();
      const entity = entityOf(body.entity);
      if (entity === null) throw invalid();
      const name = readName(body.name);
      const filters = parseTableFilters(entity, body.filters === undefined ? {} : readFilters(body.filters));
      const s = c.get("session");
      const row = await asMember(
        c,
        async (tx) =>
          (
            await tx.query<Row>(
              `insert into saved_views (workspace_id, user_id, entity, name, filters)
               values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2, $3, $4::jsonb) returning ${VIEW_COLUMNS}`,
              [s.userId, entity, name, JSON.stringify(filters)],
            )
          ).rows[0],
      );
      if (!row) throw new Error("insert returned no row");
      return c.json(savedView(row), 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.patch("/records/views/:id", async (c) => {
    try {
      const id = c.req.param("id");
      if (!UUID.test(id)) throw new HttpError(404, "not_found");
      const body = asObject(await c.req.json().catch(() => null));
      const keys = Object.keys(body);
      if (keys.length === 0 || keys.some((k) => k !== "name" && k !== "filters")) throw invalid();
      const name = body.name === undefined ? undefined : readName(body.name);
      const rawFilters = body.filters === undefined ? undefined : readFilters(body.filters);
      const row = await asMember(c, async (tx) => {
        const sets: string[] = ["updated_at = now()"];
        const params: unknown[] = [];
        if (name !== undefined) {
          params.push(name);
          sets.push(`name = $${params.length}`);
        }
        if (rawFilters !== undefined) {
          const current = (await tx.query<Row>("select entity from saved_views where id = $1", [id])).rows[0];
          if (!current) return undefined;
          const entity = entityOf(current.entity);
          if (entity === null) throw invalid();
          params.push(JSON.stringify(parseTableFilters(entity, rawFilters)));
          sets.push(`filters = $${params.length}::jsonb`);
        }
        params.push(id);
        return (
          await tx.query<Row>(`update saved_views set ${sets.join(", ")} where id = $${params.length} returning ${VIEW_COLUMNS}`, params)
        ).rows[0];
      });
      if (!row) throw new HttpError(404, "not_found");
      return c.json(savedView(row));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.delete("/records/views/:id", async (c) => {
    try {
      const id = c.req.param("id");
      if (!UUID.test(id)) throw new HttpError(404, "not_found");
      const n = await asMember(c, async (tx) => (await tx.query("delete from saved_views where id = $1", [id])).rowCount ?? 0);
      if (n === 0) throw new HttpError(404, "not_found");
      return c.body(null, 204);
    } catch (e) {
      return fail(c, e);
    }
  });
}
