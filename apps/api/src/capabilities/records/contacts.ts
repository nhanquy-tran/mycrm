import type pg from "pg";
import type { ContactView } from "@mycrm/shared";
import { CONTACT_COLUMNS, contactView } from "./helpers";
import { recordEdits } from "./edits";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?[+-]\d\d(:?\d\d)?$/;

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 404,
    readonly code: string,
  ) {
    super(code);
  }
}

export type Table = "contacts" | "companies";
export type Field = { column: string; keys: string[]; required: boolean; kind: "text" | "uuid" };
export type Values = Record<string, string | null>;
export type Row = Record<string, unknown> & { id: string; cursor_at: string };

export const CONTACT_FIELDS: Field[] = [
  { column: "first_name", keys: ["first_name", "firstName"], required: true, kind: "text" },
  { column: "last_name", keys: ["last_name", "lastName"], required: false, kind: "text" },
  { column: "email", keys: ["email"], required: false, kind: "text" },
  { column: "phone", keys: ["phone"], required: false, kind: "text" },
  { column: "title", keys: ["title"], required: false, kind: "text" },
  { column: "company_id", keys: ["companyId", "company_id"], required: false, kind: "uuid" },
];
export const COMPANY_FIELDS: Field[] = [
  { column: "name", keys: ["name"], required: true, kind: "text" },
  { column: "domain", keys: ["domain"], required: false, kind: "text" },
];

export function parseBody(body: unknown, fields: Field[], partial: boolean): Values {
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

export type Query = (key: string) => string | undefined;

function parsePage(query: Query): { limit: number; cursor: [string, string] | null } {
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

export async function listRows<V>(
  tx: pg.PoolClient,
  table: Table,
  columns: string,
  view: (r: Row) => V,
  query: Query,
): Promise<{ items: V[]; next: string | null }> {
  const { limit, cursor } = parsePage(query);
  const params: unknown[] = [];
  const where: string[] = [];
  if (table === "contacts") {
    const companyId = query("companyId");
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
  const rows = (await tx.query<Row>(sql, params)).rows;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const next = rows.length > limit && last ? Buffer.from(`${last.cursor_at}|${last.id}`).toString("base64url") : null;
  return { items: page.map(view), next };
}

export async function getRow<V>(tx: pg.PoolClient, table: Table, columns: string, view: (r: Row) => V, id: string): Promise<V> {
  if (!UUID.test(id)) throw new HttpError(404, "not_found");
  const row = (await tx.query<Row>(`select ${columns} from ${table} where id = $1`, [id])).rows[0];
  if (!row) throw new HttpError(404, "not_found");
  return view(row);
}

export type RecordWriter = { kind: "person"; workspaceId: string; userId: string } | { kind: "agent" };

// Only a person typing in the app creates person edits (ADR-0004); an agent token write leaves its audit actor only.
export async function insertRow<V>(
  tx: pg.PoolClient,
  table: Table,
  fields: Field[],
  columns: string,
  view: (r: Row) => V,
  body: unknown,
  writer: RecordWriter,
): Promise<V> {
  const values = parseBody(body, fields, false);
  const cols = Object.keys(values);
  const marks = cols.map((_, i) => `$${i + 1}`).join(", ");
  const sql = `insert into ${table} (workspace_id, ${cols.join(", ")}) values (nullif(current_setting('app.workspace_id', true), '')::uuid, ${marks}) returning ${columns}`;
  const created = (await tx.query<Row>(sql, cols.map((k) => values[k]))).rows[0];
  if (!created) throw new Error("insert returned no row");
  if (writer.kind === "person") await recordEdits(tx, writer, table, created.id, values, true);
  return view(created);
}

export const listContacts = (tx: pg.PoolClient, query: Query) => listRows<ContactView>(tx, "contacts", CONTACT_COLUMNS, contactView, query);
export const getContact = (tx: pg.PoolClient, id: string) => getRow<ContactView>(tx, "contacts", CONTACT_COLUMNS, contactView, id);
export const createContact = (tx: pg.PoolClient, body: unknown, writer: RecordWriter) =>
  insertRow<ContactView>(tx, "contacts", CONTACT_FIELDS, CONTACT_COLUMNS, contactView, body, writer);

export type RecordFailure = { status: 400 | 404 | 409; error: string };

export function recordFailure(e: unknown, table: Table = "contacts"): RecordFailure | null {
  if (e instanceof HttpError) return { status: e.status, error: e.code };
  const code = (e as { code?: string } | null)?.code;
  if (code === "23503" && table === "contacts") return { status: 400, error: "company_not_found" };
  if (code === "23505") return { status: 409, error: "conflict" };
  return null;
}
