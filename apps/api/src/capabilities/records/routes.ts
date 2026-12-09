import { Hono } from "hono";
import type { Context } from "hono";
import type pg from "pg";
import type { CompanyView, ContactView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { withWorkspace } from "../workspaces";
import { mountDeals } from "./deals";
import { recordEdits } from "./edits";
import { mountNotes } from "./notes";
import { mountStages } from "./stages";
import { mountTasks } from "./tasks";
import { mountTimeline, pgTimelineSources } from "./timeline";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?[+-]\d\d(:?\d\d)?$/;

class HttpError extends Error {
  constructor(
    readonly status: 400 | 404,
    readonly code: string,
  ) {
    super(code);
  }
}

type Table = "contacts" | "companies";
type Field = { column: string; keys: string[]; required: boolean; kind: "text" | "uuid" };

const CONTACT_FIELDS: Field[] = [
  { column: "first_name", keys: ["first_name", "firstName"], required: true, kind: "text" },
  { column: "last_name", keys: ["last_name", "lastName"], required: false, kind: "text" },
  { column: "email", keys: ["email"], required: false, kind: "text" },
  { column: "phone", keys: ["phone"], required: false, kind: "text" },
  { column: "title", keys: ["title"], required: false, kind: "text" },
  { column: "company_id", keys: ["companyId", "company_id"], required: false, kind: "uuid" },
];
const COMPANY_FIELDS: Field[] = [
  { column: "name", keys: ["name"], required: true, kind: "text" },
  { column: "domain", keys: ["domain"], required: false, kind: "text" },
];

type Values = Record<string, string | null>;

function parseBody(body: unknown, fields: Field[], partial: boolean): Values {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(400, "invalid_request");
  const input = body as Record<string, unknown>;
  const out: Values = {};
  for (const f of fields) {
    const key = f.keys.find((k) => Object.hasOwn(input, k));
    if (key === undefined) {
      if (f.required && !partial) throw new HttpError(400, "invalid_request");
      continue;
    }
    const v = input[key];
    if (v === null) {
      if (f.required) throw new HttpError(400, "invalid_request");
      out[f.column] = null;
      continue;
    }
    if (typeof v !== "string") throw new HttpError(400, "invalid_request");
    if (f.kind === "uuid") {
      if (!UUID.test(v)) throw new HttpError(400, "invalid_request");
      out[f.column] = v;
      continue;
    }
    const t = v.trim();
    if (f.required && t === "") throw new HttpError(400, "invalid_request");
    out[f.column] = t;
  }
  return out;
}

function parsePage(query: (k: string) => string | undefined): { limit: number; cursor: [string, string] | null } {
  const rawLimit = query("limit");
  let limit = 50;
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit)) throw new HttpError(400, "invalid_request");
    limit = Number(rawLimit);
    if (limit < 1 || limit > 100) throw new HttpError(400, "invalid_request");
  }
  const raw = query("cursor");
  if (raw === undefined) return { limit, cursor: null };
  const [ts, id, ...rest] = Buffer.from(raw, "base64url").toString("utf8").split("|");
  if (ts === undefined || id === undefined || rest.length > 0 || !TIMESTAMP.test(ts) || !UUID.test(id)) {
    throw new HttpError(400, "invalid_cursor");
  }
  return { limit, cursor: [ts, id] };
}

type Row = Record<string, unknown> & { id: string; cursor_at: string };

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const orNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

const contactView = (r: Row): ContactView => ({
  id: r.id,
  companyId: orNull(r.company_id),
  firstName: String(r.first_name),
  lastName: orNull(r.last_name),
  email: orNull(r.email),
  phone: orNull(r.phone),
  title: orNull(r.title),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});
const companyView = (r: Row): CompanyView => ({
  id: r.id,
  name: String(r.name),
  domain: orNull(r.domain),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

const CONTACT_COLUMNS = "id, company_id, first_name, last_name, email, phone, title, created_at, updated_at, created_at::text as cursor_at";
const COMPANY_COLUMNS = "id, name, domain, created_at, updated_at, created_at::text as cursor_at";

export function recordsRoutes(pool: pg.Pool): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const run = <T>(c: Context<AppEnv>, write: boolean, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> => {
    const s = c.get("session");
    return withWorkspace(pool, s.workspaceId, fn, write ? { kind: "person", id: s.userId } : undefined);
  };

  const fail = (c: Context<AppEnv>, e: unknown, table: Table): Response => {
    if (e instanceof HttpError) return c.json({ error: e.code }, e.status);
    const code = (e as { code?: string } | null)?.code;
    if (code === "23503" && table === "contacts") return c.json({ error: "company_not_found" }, 400);
    if (code === "23505") return c.json({ error: "conflict" }, 409);
    return c.json({ error: "unavailable" }, 503);
  };

  const mount = <V>(table: Table, fields: Field[], columns: string, view: (r: Row) => V) => {
    const base = `/records/${table}`;
    const guardId = (id: string) => {
      if (!UUID.test(id)) throw new HttpError(404, "not_found");
    };

    app.get(base, async (c) => {
      try {
        const { limit, cursor } = parsePage((k) => c.req.query(k));
        const params: unknown[] = [];
        const where: string[] = [];
        if (table === "contacts") {
          const companyId = c.req.query("companyId");
          if (companyId !== undefined) {
            if (!UUID.test(companyId)) throw new HttpError(400, "invalid_request");
            params.push(companyId);
            where.push(`company_id = $${params.length}`);
          }
        }
        if (cursor) {
          params.push(cursor[0], cursor[1]);
          where.push(`(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
        }
        params.push(limit + 1);
        const sql = `select ${columns} from ${table}${where.length ? ` where ${where.join(" and ")}` : ""} order by created_at desc, id desc limit $${params.length}`;
        const rows = await run(c, false, async (tx) => (await tx.query<Row>(sql, params)).rows);
        const page = rows.slice(0, limit);
        const last = page[page.length - 1];
        const next = rows.length > limit && last ? Buffer.from(`${last.cursor_at}|${last.id}`).toString("base64url") : null;
        return c.json({ [table]: page.map(view), next });
      } catch (e) {
        return fail(c, e, table);
      }
    });

    app.post(base, async (c) => {
      try {
        const values = parseBody(await c.req.json().catch(() => null), fields, false);
        const cols = Object.keys(values);
        const marks = cols.map((_, i) => `$${i + 1}`).join(", ");
        const sql = `insert into ${table} (workspace_id, ${cols.join(", ")}) values (nullif(current_setting('app.workspace_id', true), '')::uuid, ${marks}) returning ${columns}`;
        const s = c.get("session");
        const row = await run(c, true, async (tx) => {
          const created = (await tx.query<Row>(sql, cols.map((k) => values[k]))).rows[0];
          if (created) await recordEdits(tx, s, table, created.id, values, true);
          return created;
        });
        if (!row) throw new Error("insert returned no row");
        return c.json(view(row), 201);
      } catch (e) {
        return fail(c, e, table);
      }
    });

    app.get(`${base}/:id`, async (c) => {
      try {
        const id = c.req.param("id");
        guardId(id);
        const row = await run(c, false, async (tx) => (await tx.query<Row>(`select ${columns} from ${table} where id = $1`, [id])).rows[0]);
        if (!row) throw new HttpError(404, "not_found");
        return c.json(view(row));
      } catch (e) {
        return fail(c, e, table);
      }
    });

    app.patch(`${base}/:id`, async (c) => {
      try {
        const id = c.req.param("id");
        guardId(id);
        const values = parseBody(await c.req.json().catch(() => null), fields, true);
        const cols = Object.keys(values);
        const sets = [...cols.map((k, i) => `${k} = $${i + 1}`), "updated_at = now()"];
        const sql = `update ${table} set ${sets.join(", ")} where id = $${cols.length + 1} returning ${columns}`;
        const s = c.get("session");
        const row = await run(c, true, async (tx) => {
          const updated = (await tx.query<Row>(sql, [...cols.map((k) => values[k]), id])).rows[0];
          if (updated) await recordEdits(tx, s, table, id, values, false);
          return updated;
        });
        if (!row) throw new HttpError(404, "not_found");
        return c.json(view(row));
      } catch (e) {
        return fail(c, e, table);
      }
    });

    app.delete(`${base}/:id`, async (c) => {
      try {
        const id = c.req.param("id");
        guardId(id);
        const n = await run(c, true, async (tx) => (await tx.query(`delete from ${table} where id = $1`, [id])).rowCount ?? 0);
        if (n === 0) throw new HttpError(404, "not_found");
        return c.body(null, 204);
      } catch (e) {
        return fail(c, e, table);
      }
    });
  };

  mount("contacts", CONTACT_FIELDS, CONTACT_COLUMNS, contactView);
  mount("companies", COMPANY_FIELDS, COMPANY_COLUMNS, companyView);
  mountStages(app, pool);
  mountDeals(app, pool);
  mountTasks(app, pool);
  mountNotes(app, pool);
  mountTimeline(app, pgTimelineSources(pool));
  return app;
}
