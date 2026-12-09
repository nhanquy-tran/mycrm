import { Hono } from "hono";
import type { Context } from "hono";
import type pg from "pg";
import type { ContactView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { memoryTx } from "../memory";
import { recordsReader, recordsWriter } from "../records";
import { withWorkspace } from "../workspaces";
import { suggestMerges } from "./merge-scan";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?[+-]\d\d(:?\d\d)?$/;

export type MergeSuggestionView = {
  id: string;
  score: number;
  reason: string;
  status: string;
  keep: ContactView;
  drop: ContactView;
  createdAt: string;
};

class HttpError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: string,
  ) {
    super(code);
  }
}

type SuggestionRow = {
  id: string;
  contact_a: string;
  contact_b: string;
  score: number;
  reason: string;
  status: string;
  created_at: Date;
  cursor_at: string;
};

// the older contact is kept; equal ages keep the smaller id
const keepFirst = (x: ContactView, y: ContactView): boolean => (x.createdAt === y.createdAt ? x.id < y.id : x.createdAt < y.createdAt);

async function addressesOf(client: pg.PoolClient, contactId: string): Promise<string[]> {
  const ids = await client.query("select value from entity_identities where kind = 'email' and contact_id = $1", [contactId]);
  const found = (ids.rows as { value: string }[]).map((r) => r.value);
  const email = (await recordsReader(client).contactsByIds([contactId]))[0]?.email?.trim().toLowerCase();
  if (email) found.push(email);
  return [...new Set(found)].sort();
}

async function accept(client: pg.PoolClient, id: string): Promise<string> {
  const found = (await client.query("select workspace_id, contact_a, contact_b, status from merge_suggestions where id = $1", [id])).rows[0] as
    | { workspace_id: string; contact_a: string; contact_b: string; status: string }
    | undefined;
  if (!found) throw new HttpError(404, "not_found");
  if (found.status === "rejected") throw new HttpError(409, "already_decided");
  const reader = recordsReader(client);
  const pair = await reader.contactsByIds([found.contact_a, found.contact_b]);
  const [x, y] = pair;
  if (pair.length !== 2 || !x || !y) throw new HttpError(404, "not_found");
  const [keep, drop] = keepFirst(x, y) ? [x, y] : [y, x];

  const before = await addressesOf(client, drop.id);
  for (const address of before) {
    await client.query("select pg_advisory_xact_lock(hashtextextended($1::text, 0))", [`${found.workspace_id}:email:${address}`]);
  }
  const locked = await reader.lockContacts([found.contact_a, found.contact_b]);
  if (locked.length !== 2) throw new HttpError(404, "not_found");
  const after = await addressesOf(client, drop.id);
  if (after.some((a) => !before.includes(a))) throw new HttpError(409, "merge_conflict");

  const decided = await client.query("update merge_suggestions set status = 'accepted', decided_at = now() where id = $1 and status = 'pending' returning id", [id]);
  if (decided.rowCount === 0) throw new HttpError(404, "not_found");

  await client.query("update entity_identities set contact_id = $1 where kind = 'email' and contact_id = $2", [keep.id, drop.id]);
  const email = drop.email?.trim().toLowerCase();
  if (email) {
    await client.query(
      `insert into entity_identities (workspace_id, kind, value, contact_id)
       values (nullif(current_setting('app.workspace_id', true), '')::uuid, 'email', $1, $2)
       on conflict (workspace_id, kind, value) do nothing`,
      [email, keep.id],
    );
  }
  await memoryTx(client).moveContactFacts(drop.id, keep.id);
  await recordsWriter(client).mergeContacts(keep.id, drop.id);
  return keep.id;
}

async function reject(client: pg.PoolClient, id: string): Promise<void> {
  const r = await client.query("update merge_suggestions set status = 'rejected', decided_at = now() where id = $1 and status = 'pending' returning id", [id]);
  if (r.rowCount === 1) return;
  const exists = await client.query("select 1 from merge_suggestions where id = $1", [id]);
  throw exists.rowCount === 1 ? new HttpError(409, "already_decided") : new HttpError(404, "not_found");
}

function parseList(query: (k: string) => string | undefined): { status: string; limit: number; cursor: [string, string] | null } {
  const status = query("status") ?? "pending";
  if (status !== "pending" && status !== "rejected") throw new HttpError(400, "invalid_request");
  const rawLimit = query("limit");
  let limit = 50;
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit)) throw new HttpError(400, "invalid_request");
    limit = Number(rawLimit);
    if (limit < 1 || limit > 100) throw new HttpError(400, "invalid_request");
  }
  const raw = query("cursor");
  if (raw === undefined) return { status, limit, cursor: null };
  const parts = Buffer.from(raw, "base64url").toString("utf8").split("|");
  const [ts, id] = parts;
  if (parts.length !== 2 || ts === undefined || id === undefined || !TIMESTAMP.test(ts) || !UUID.test(id)) throw new HttpError(400, "invalid_cursor");
  return { status, limit, cursor: [ts, id] };
}

export function mergeSuggestionRoutes(pool: pg.Pool): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const run = <T>(c: Context<AppEnv>, write: boolean, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> => {
    const s = c.get("session");
    return withWorkspace(pool, s.workspaceId, fn, write ? { kind: "person", id: s.userId } : undefined);
  };
  const fail = (c: Context<AppEnv>, e: unknown): Response => {
    if (e instanceof HttpError) return c.json({ error: e.code }, e.status);
    return c.json({ error: "unavailable" }, 503);
  };
  const guardId = (id: string) => {
    if (!UUID.test(id)) throw new HttpError(404, "not_found");
  };

  app.get("/merge-suggestions", async (c) => {
    try {
      const { status, limit, cursor } = parseList((k) => c.req.query(k));
      const params: unknown[] = [status];
      let after = "";
      if (cursor) {
        params.push(cursor[0], cursor[1]);
        after = " and (created_at, id) < ($2::timestamptz, $3::uuid)";
      }
      params.push(limit + 1);
      const sql = `select id, contact_a, contact_b, score, reason, status, created_at, created_at::text as cursor_at
        from merge_suggestions where status = $1${after} order by created_at desc, id desc limit $${params.length}`;
      const body = await run(c, false, async (tx) => {
        const rows = (await tx.query<SuggestionRow>(sql, params)).rows;
        const page = rows.slice(0, limit);
        const contacts = new Map((await recordsReader(tx).contactsByIds(page.flatMap((r) => [r.contact_a, r.contact_b]))).map((v) => [v.id, v]));
        const suggestions: MergeSuggestionView[] = page.flatMap((r) => {
          const x = contacts.get(r.contact_a);
          const y = contacts.get(r.contact_b);
          if (!x || !y) return [];
          const [keep, drop] = keepFirst(x, y) ? [x, y] : [y, x];
          return [{ id: r.id, score: r.score, reason: r.reason, status: r.status, keep, drop, createdAt: r.created_at.toISOString() }];
        });
        const last = page[page.length - 1];
        const next = rows.length > limit && last ? Buffer.from(`${last.cursor_at}|${last.id}`).toString("base64url") : null;
        return { suggestions, next };
      });
      return c.json(body);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/merge-suggestions/scan", async (c) => {
    try {
      return c.json({ created: await run(c, true, suggestMerges) });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/merge-suggestions/:id/accept", async (c) => {
    try {
      const id = c.req.param("id");
      guardId(id);
      return c.json({ keepId: await run(c, true, (tx) => accept(tx, id)) });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/merge-suggestions/:id/reject", async (c) => {
    try {
      const id = c.req.param("id");
      guardId(id);
      await run(c, true, (tx) => reject(tx, id));
      return c.body(null, 204);
    } catch (e) {
      return fail(c, e);
    }
  });

  return app;
}
