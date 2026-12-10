import { Hono } from "hono";
import type { Context } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { withWorkspace } from "../workspaces";
import { mountDeals } from "./deals";
import { recordEdits } from "./edits";
import { COMPANY_COLUMNS, CONTACT_COLUMNS, companyView, contactView } from "./helpers";
import {
  COMPANY_FIELDS,
  CONTACT_FIELDS,
  HttpError,
  UUID,
  getRow,
  insertRow,
  listRows,
  parseBody,
  recordFailure,
  type Field,
  type Row,
  type Table,
} from "./contacts";
import { mountViews } from "./views";
import { mountNotes } from "./notes";
import { mountStages } from "./stages";
import { mountTasks } from "./tasks";
import { mountTimeline, pgTimelineSources, type EventSummaryLookup } from "./timeline";

export function recordsRoutes(pool: pg.Pool, summaries?: EventSummaryLookup): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const run = <T>(c: Context<AppEnv>, write: boolean, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> => {
    const s = c.get("session");
    return withWorkspace(pool, s.workspaceId, fn, write ? { kind: "person", id: s.userId } : undefined);
  };

  const fail = (c: Context<AppEnv>, e: unknown, table: Table): Response => {
    const known = recordFailure(e, table);
    return known ? c.json({ error: known.error }, known.status) : c.json({ error: "unavailable" }, 503);
  };

  const mount = <V>(table: Table, fields: Field[], columns: string, view: (r: Row) => V) => {
    const base = `/records/${table}`;
    const guardId = (id: string) => {
      if (!UUID.test(id)) throw new HttpError(404, "not_found");
    };

    app.get(base, async (c) => {
      try {
        const { items, next } = await run(c, false, (tx) => listRows(tx, table, columns, view, (k) => c.req.query(k)));
        return c.json({ [table]: items, next });
      } catch (e) {
        return fail(c, e, table);
      }
    });

    app.post(base, async (c) => {
      try {
        const body = await c.req.json().catch(() => null);
        const s = c.get("session");
        const created = await run(c, true, (tx) =>
          insertRow(tx, table, fields, columns, view, body, { kind: "person", workspaceId: s.workspaceId, userId: s.userId }),
        );
        return c.json(created, 201);
      } catch (e) {
        return fail(c, e, table);
      }
    });

    app.get(`${base}/:id`, async (c) => {
      try {
        return c.json(await run(c, false, (tx) => getRow(tx, table, columns, view, c.req.param("id"))));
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
  mountViews(app, pool);
  mountTasks(app, pool);
  mountNotes(app, pool);
  mountTimeline(app, pgTimelineSources(pool), summaries);
  return app;
}
