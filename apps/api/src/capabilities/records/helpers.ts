import { Hono } from "hono";
import type { Context } from "hono";
import type pg from "pg";
import type { CompanyView, ContactView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { withWorkspace } from "../workspaces";
import { recordEdits } from "./edits";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP_TEXT = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?[+-]\d\d(:?\d\d)?$/;
const ISO_ZONED = /^\d{4}-\d\d-\d\d[Tt]\d\d:\d\d(:\d\d(\.\d+)?)?([Zz]|[+-]\d\d:\d\d)$/;
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const INT_MAX = 2147483647;

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 404,
    readonly code: string,
  ) {
    super(code);
  }
}

export const invalid = (code = "invalid_request"): HttpError => new HttpError(400, code);

export type Values = Record<string, string | number | null>;
export type Row = Record<string, unknown> & { id: string };

export const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
export const orNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
export const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));

export const CONTACT_COLUMNS = "id, company_id, first_name, last_name, email, phone, title, created_at, updated_at, created_at::text as cursor_at";
export const COMPANY_COLUMNS = "id, name, domain, created_at, updated_at, created_at::text as cursor_at";

export const contactView = (r: Row): ContactView => ({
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
export const companyView = (r: Row): CompanyView => ({
  id: r.id,
  name: String(r.name),
  domain: orNull(r.domain),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

type Kind = "text" | "uuid" | "int" | "amount" | "timestamp";
export type Field = { column: string; keys: string[]; required?: boolean; notNull?: boolean; kind: Kind };

function parseValue(kind: Kind, v: unknown, required: boolean): string | number {
  if (kind === "int") {
    if (typeof v !== "number" || !Number.isInteger(v) || Math.abs(v) > INT_MAX) throw invalid();
    return v;
  }
  if (typeof v !== "string") throw invalid();
  if (kind === "uuid") {
    if (!UUID.test(v)) throw invalid();
    return v;
  }
  if (kind === "amount") {
    if (!AMOUNT.test(v)) throw invalid();
    return v;
  }
  if (kind === "timestamp") {
    if (!ISO_ZONED.test(v) || Number.isNaN(Date.parse(v))) throw invalid();
    return v;
  }
  const t = v.trim();
  if (required && t === "") throw invalid();
  return t;
}

export function asObject(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw invalid();
  return body as Record<string, unknown>;
}

export function readFields(input: Record<string, unknown>, fields: Field[], partial: boolean): Values {
  const out: Values = {};
  for (const f of fields) {
    const key = f.keys.find((k) => Object.hasOwn(input, k));
    if (key === undefined) {
      if (f.required && !partial) throw invalid();
      continue;
    }
    const v = input[key];
    if (v === null) {
      if (f.required || f.notNull) throw invalid();
      out[f.column] = null;
      continue;
    }
    out[f.column] = parseValue(f.kind, v, Boolean(f.required));
  }
  return out;
}

const LINKS = [
  { column: "deal_id", keys: ["dealId", "deal_id"] },
  { column: "contact_id", keys: ["contactId", "contact_id"] },
  { column: "company_id", keys: ["companyId", "company_id"] },
];

// The task/note link rule: exactly one non-null link on create; on patch, none leaves links alone, any moves the link.
export function readLinks(input: Record<string, unknown>, partial: boolean): Values {
  const out: Values = {};
  let present = false;
  let nonNull = 0;
  for (const l of LINKS) {
    const key = l.keys.find((k) => Object.hasOwn(input, k));
    out[l.column] = null;
    if (key === undefined) continue;
    present = true;
    const v = input[key];
    if (v === null) continue;
    if (typeof v !== "string" || !UUID.test(v)) throw invalid();
    out[l.column] = v;
    nonNull += 1;
  }
  if (!present && partial) return {};
  if (nonNull !== 1) throw invalid("invalid_link");
  return out;
}

export function parsePage(query: (k: string) => string | undefined): { limit: number; cursor: string | null } {
  const rawLimit = query("limit");
  let limit = 50;
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit)) throw invalid();
    limit = Number(rawLimit);
    if (limit < 1 || limit > 100) throw invalid();
  }
  return { limit, cursor: query("cursor") ?? null };
}

export const encodeCursor = (text: string): string => Buffer.from(text).toString("base64url");
export const decodeCursor = (raw: string): string => Buffer.from(raw, "base64url").toString("utf8");

// Cursor shape of the newest-first lists: `<created_at text>|<id>`.
export const createdOrder = {
  orderBy: "created_at desc, id desc",
  after: (i: number) => `(created_at, id) < ($${i}::timestamptz, $${i + 1}::uuid)`,
  encode: (r: Row) => encodeCursor(`${String(r.cursor_at)}|${r.id}`),
  decode: (raw: string): string[] => {
    const parts = decodeCursor(raw).split("|");
    const [ts, id] = parts;
    if (parts.length !== 2 || ts === undefined || id === undefined || !TIMESTAMP_TEXT.test(ts) || !UUID.test(id)) throw invalid("invalid_cursor");
    return [ts, id];
  },
};

export type Order = {
  orderBy: string;
  after: (firstParam: number) => string;
  encode: (r: Row) => string;
  decode: (raw: string) => (string | number)[];
};

export type Resource<V> = {
  path: string;
  table: string;
  listKey: string;
  columns: string;
  view: (r: Row) => V;
  parse: (body: unknown, partial: boolean) => Values;
  order: Order;
  recordsEdits?: boolean;
};

export function mountResource<V>(app: Hono<AppEnv>, pool: pg.Pool, r: Resource<V>): void {
  const base = `/records/${r.path}`;

  const run = <T>(c: Context<AppEnv>, write: boolean, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> => {
    const s = c.get("session");
    return withWorkspace(pool, s.workspaceId, fn, write ? { kind: "person", id: s.userId } : undefined);
  };

  const fail = (c: Context<AppEnv>, e: unknown): Response => {
    if (e instanceof HttpError) return c.json({ error: e.code }, e.status);
    const code = (e as { code?: string } | null)?.code;
    if (code === "23503") return c.json({ error: "link_not_found" }, 400);
    if (code === "23505") return c.json({ error: "conflict" }, 409);
    if (code === "23514") return c.json({ error: "invalid_request" }, 400);
    return c.json({ error: "unavailable" }, 503);
  };

  const guardId = (id: string) => {
    if (!UUID.test(id)) throw new HttpError(404, "not_found");
  };

  app.get(base, async (c) => {
    try {
      const { limit, cursor } = parsePage((k) => c.req.query(k));
      const params: unknown[] = [];
      let where = "";
      if (cursor !== null) {
        const values = r.order.decode(cursor);
        where = ` where ${r.order.after(1)}`;
        params.push(...values);
      }
      params.push(limit + 1);
      const sql = `select ${r.columns} from ${r.table}${where} order by ${r.order.orderBy} limit $${params.length}`;
      const rows = await run(c, false, async (tx) => (await tx.query<Row>(sql, params)).rows);
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      const next = rows.length > limit && last ? r.order.encode(last) : null;
      return c.json({ [r.listKey]: page.map(r.view), next });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post(base, async (c) => {
    try {
      const values = r.parse(await c.req.json().catch(() => null), false);
      const cols = Object.keys(values);
      const marks = cols.map((_, i) => `$${i + 1}`).join(", ");
      const sql = `insert into ${r.table} (workspace_id, ${cols.join(", ")}) values (nullif(current_setting('app.workspace_id', true), '')::uuid, ${marks}) returning ${r.columns}`;
      const s = c.get("session");
      const row = await run(c, true, async (tx) => {
        const created = (await tx.query<Row>(sql, cols.map((k) => values[k]))).rows[0];
        if (created && r.recordsEdits) await recordEdits(tx, s, r.table, created.id, values, true);
        return created;
      });
      if (!row) throw new Error("insert returned no row");
      return c.json(r.view(row), 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get(`${base}/:id`, async (c) => {
    try {
      const id = c.req.param("id");
      guardId(id);
      const row = await run(c, false, async (tx) => (await tx.query<Row>(`select ${r.columns} from ${r.table} where id = $1`, [id])).rows[0]);
      if (!row) throw new HttpError(404, "not_found");
      return c.json(r.view(row));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.patch(`${base}/:id`, async (c) => {
    try {
      const id = c.req.param("id");
      guardId(id);
      const values = r.parse(await c.req.json().catch(() => null), true);
      const cols = Object.keys(values);
      const sets = [...cols.map((k, i) => `${k} = $${i + 1}`), "updated_at = now()"];
      const sql = `update ${r.table} set ${sets.join(", ")} where id = $${cols.length + 1} returning ${r.columns}`;
      const s = c.get("session");
      const row = await run(c, true, async (tx) => {
        const updated = (await tx.query<Row>(sql, [...cols.map((k) => values[k]), id])).rows[0];
        if (updated && r.recordsEdits) await recordEdits(tx, s, r.table, id, values, false);
        return updated;
      });
      if (!row) throw new HttpError(404, "not_found");
      return c.json(r.view(row));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.delete(`${base}/:id`, async (c) => {
    try {
      const id = c.req.param("id");
      guardId(id);
      const n = await run(c, true, async (tx) => (await tx.query(`delete from ${r.table} where id = $1`, [id])).rowCount ?? 0);
      if (n === 0) throw new HttpError(404, "not_found");
      return c.body(null, 204);
    } catch (e) {
      return fail(c, e);
    }
  });
}
