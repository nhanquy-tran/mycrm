import { Hono } from "hono";
import type { Context } from "hono";
import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";
import type { CustomValue } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { COLUMNS, createDefinition, view, type DefRow } from "./definitions";
import { describeField } from "./describe";
import { backfillField, previewField } from "./fill";
import { RECORD_TABLES, evidenceTx } from "../evidence";
import { requireRole, withWorkspace } from "../workspaces";
import { KEY_PATTERN, OBJECTS, UUID, parseDefinition, validateCustomValue } from "./validate";

class HttpError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: string,
  ) {
    super(code);
  }
}

export type CustomisationDeps = { ai: AiRouter };

export function customisationRoutes(pool: pg.Pool, deps: Partial<CustomisationDeps> = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const run = <T>(c: Context<AppEnv>, write: boolean, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T> => {
    const s = c.get("session");
    return withWorkspace(pool, s.workspaceId, fn, write ? { kind: "person", id: s.userId } : undefined);
  };

  const fail = (c: Context<AppEnv>, e: unknown): Response => {
    if (e instanceof HttpError) return c.json({ error: e.code }, e.status);
    const code = (e as { code?: string } | null)?.code;
    if (code === "23505") return c.json({ error: "duplicate" }, 409);
    if (code === "CF001") return c.json({ error: "limit_reached" }, 409);
    return c.json({ error: "unavailable" }, 503);
  };

  const guardTarget = (object: string, recordId: string): void => {
    if (!(RECORD_TABLES as readonly string[]).includes(object) || !UUID.test(recordId)) throw new HttpError(404, "not_found");
  };

  const lockRecord = async (tx: pg.PoolClient, object: string, recordId: string): Promise<void> => {
    const found = await tx.query(`select id from ${object} where id = $1 for update`, [recordId]);
    if (found.rows.length === 0) throw new HttpError(404, "not_found");
  };

  app.post("/customisation/fields", requireRole("admin"), async (c) => {
    try {
      const input = parseDefinition(await c.req.json().catch(() => null));
      if (!input) throw new HttpError(400, "invalid_request");
      const s = c.get("session");
      const created = await run(c, true, (tx) => createDefinition(tx, s.workspaceId, input));
      return c.json(created, 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/customisation/fields/describe", requireRole("admin"), async (c) => {
    const s = c.get("session");
    const body = (await c.req.json().catch(() => null)) as { sentence?: unknown } | null;
    const out = await describeField(pool, deps.ai, { workspaceId: s.workspaceId, userId: s.userId }, body?.sentence);
    return c.json(out.body, out.status);
  });

  for (const [name, handle] of [["preview", previewField], ["backfill", backfillField]] as const) {
    app.post(`/customisation/fields/:id/${name}`, requireRole("admin"), async (c) => {
      const s = c.get("session");
      const res = await handle(pool, deps.ai, { workspaceId: s.workspaceId, userId: s.userId }, c.req.param("id"));
      c.header("cache-control", "no-store");
      return c.json(res.body, res.status);
    });
  }

  app.get("/customisation/fields", async (c) => {
    try {
      const object = c.req.query("object");
      if (object !== undefined && !(OBJECTS as readonly string[]).includes(object)) throw new HttpError(400, "invalid_request");
      const rows = await run(c, false, async (tx) =>
        (
          await tx.query<DefRow>(
            `select ${COLUMNS} from custom_field_definitions where ($1::text is null or object = $1) order by created_at, id`,
            [object ?? null],
          )
        ).rows,
      );
      c.header("cache-control", "no-store");
      return c.json({ fields: rows.map(view) });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.delete("/customisation/fields/:id", requireRole("admin"), async (c) => {
    try {
      const id = c.req.param("id");
      if (!UUID.test(id)) throw new HttpError(404, "not_found");
      const body = (await c.req.json().catch(() => null)) as { confirmKey?: unknown } | null;
      const confirm = body && typeof body === "object" ? body.confirmKey : undefined;
      await run(c, true, async (tx) => {
        const found = await tx.query<{ key: string }>("select key from custom_field_definitions where id = $1", [id]);
        const key = found.rows[0]?.key;
        if (key === undefined) throw new HttpError(404, "not_found");
        if (confirm !== key) throw new HttpError(400, "confirmation_required");
        await tx.query("delete from custom_field_definitions where id = $1", [id]);
      });
      return c.body(null, 204);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.put("/customisation/values/:object/:recordId/:key", requireRole("member"), async (c) => {
    try {
      const { object, recordId, key } = c.req.param();
      guardTarget(object, recordId);
      const body = (await c.req.json().catch(() => null)) as { value?: unknown } | null;
      const raw = body && typeof body === "object" ? body.value : undefined;
      if (raw !== null && typeof raw !== "string") throw new HttpError(400, "invalid_request");
      const s = c.get("session");
      const stored = await run(c, true, async (tx) => {
        await lockRecord(tx, object, recordId);
        const def = await tx.query<{ id: string; type: string; choices: string[] | null }>(
          "select id, type, choices from custom_field_definitions where object = $1 and key = $2",
          [object, key],
        );
        const d = KEY_PATTERN.test(key) ? def.rows[0] : undefined;
        if (!d) throw new HttpError(404, "not_found");
        let value: string | null = null;
        if (raw === null) {
          await tx.query("delete from custom_field_values where definition_id = $1 and record_id = $2", [d.id, recordId]);
        } else {
          value = validateCustomValue(d.type, d.choices, raw);
          if (value === null) throw new HttpError(400, "invalid_request");
          await tx.query(
            `insert into custom_field_values (workspace_id, definition_id, record_id, value, updated_by)
             values ($1, $2, $3, $4, $5)
             on conflict (definition_id, record_id) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
            [s.workspaceId, d.id, recordId, value, s.userId],
          );
        }
        await evidenceTx(tx).recordPersonEdit(
          s.workspaceId,
          { recordTable: object, recordId, field: `custom.${key}`, value },
          { kind: "person", id: s.userId },
        );
        return value;
      });
      return c.json({ key, value: stored });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/customisation/values/:object/:recordId", async (c) => {
    try {
      const { object, recordId } = c.req.param();
      guardTarget(object, recordId);
      const fields = await run(c, false, async (tx) => {
        const rec = await tx.query(`select id from ${object} where id = $1`, [recordId]);
        if (rec.rows.length === 0) throw new HttpError(404, "not_found");
        const r = await tx.query<DefRow & { value: string | null }>(
          `select d.id, d.object, d.key, d.label, d.type, d.choices, d.created_at, v.value
           from custom_field_definitions d
           left join custom_field_values v on v.definition_id = d.id and v.record_id = $2
           where d.object = $1 order by d.created_at, d.id`,
          [object, recordId],
        );
        return r.rows.map((row): CustomValue => ({ ...view(row), value: row.value }));
      });
      c.header("cache-control", "no-store");
      return c.json({ fields });
    } catch (e) {
      return fail(c, e);
    }
  });

  return app;
}
