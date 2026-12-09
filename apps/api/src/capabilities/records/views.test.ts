import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../../app";
import { recordsRoutes } from "./routes";

const WS = randomUUID();
const USER = randomUUID();

type Fake = { pool: pg.Pool; connects: () => number; dataQueries: () => string[] };

// A pool whose clients answer transaction control and set_config, and throw on any other statement when `throwing`.
function fakePool(throwing: boolean): Fake {
  let connects = 0;
  const data: string[] = [];
  const pool = {
    async connect() {
      connects += 1;
      return {
        async query(sql: string) {
          if (/^\s*(begin|commit|rollback|set local role)/i.test(sql) || /set_config/i.test(sql)) return { rows: [], rowCount: 0 };
          data.push(sql);
          if (throwing) throw new Error("db down");
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    on() {},
  };
  return { pool: pool as unknown as pg.Pool, connects: () => connects, dataQueries: () => data };
}

function appWith(pool: pg.Pool): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("session", { sessionId: randomUUID(), userId: USER, workspaceId: WS, role: "member" });
    await next();
  });
  app.route("/", recordsRoutes(pool));
  return app;
}

const send = (app: Hono<AppEnv>, method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe("table views routes (fake store)", () => {
  it("REC-51 invalid filters, cursor and entity answer 400 and 404", async () => {
    const fake = fakePool(false);
    const app = appWith(fake.pool);
    const cases: [string, number, string | null][] = [
      ["/records/table/companies?companyId=" + randomUUID(), 400, "invalid_request"],
      ["/records/table/contacts?stageId=" + randomUUID(), 400, "invalid_request"],
      ["/records/table/contacts?companyId=nope", 400, "invalid_request"],
      ["/records/table/contacts?q=", 400, "invalid_request"],
      ["/records/table/contacts?limit=0", 400, "invalid_request"],
      ["/records/table/contacts?cursor=not-a-cursor", 400, "invalid_cursor"],
      ["/records/table/tasks", 404, null],
    ];
    for (const [path, status, error] of cases) {
      const res = await app.request(path);
      expect(res.status, path).toBe(status);
      if (error) expect(await res.json(), path).toEqual({ error });
    }
    expect(fake.connects()).toBe(0);
  });

  it("REC-53 invalid bodies answer 400 and a store failure answers 503", async () => {
    const fake = fakePool(true);
    const app = appWith(fake.pool);
    const id = randomUUID();
    const invalid = [
      await send(app, "POST", "/records/views", { entity: "contacts", name: "   ", filters: {} }),
      await send(app, "POST", "/records/views", { entity: "tasks", name: "Hot", filters: {} }),
      await send(app, "POST", "/records/views", { entity: "contacts", name: "Hot", filters: { stageId: randomUUID() } }),
      await send(app, "POST", "/records/views", { entity: "contacts", name: "Hot", filters: {}, user_id: randomUUID() }),
      await send(app, "PATCH", `/records/views/${id}`, { entity: "deals" }),
    ];
    expect(invalid.map((r) => r.status)).toEqual([400, 400, 400, 400, 400]);
    expect(fake.connects()).toBe(0);

    const create = await send(app, "POST", "/records/views", { entity: "contacts", name: "Hot", filters: { q: "ann" } });
    const table = await app.request("/records/table/deals");
    expect([create.status, table.status]).toEqual([503, 503]);
    expect(await create.json()).toEqual({ error: "unavailable" });
    expect(await table.json()).toEqual({ error: "unavailable" });
    expect(fake.dataQueries().some((q) => /^\s*(insert|update|delete)/i.test(q) && !/saved_views/i.test(q))).toBe(false);
  });
});
