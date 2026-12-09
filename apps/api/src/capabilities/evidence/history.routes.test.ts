import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../../app";
import { sessionAndRole } from "../workspaces";
import { evidenceRoutes } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const R = randomUUID();

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

// session lookups succeed; every other query is recorded and answered by `answer`
function fakePool(role: string, answer: (sql: string) => Record<string, unknown>[] | Error = () => []) {
  const dataQueries: string[] = [];
  const client = {
    query: async (sql: string) => {
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: randomUUID(), role }] };
      }
      const lower = sql.trim().toLowerCase();
      if (lower.includes("field_values") || lower.includes("person_edits")) {
        dataQueries.push(sql);
        const out = answer(sql);
        if (out instanceof Error) throw out;
        return { rows: out, command: "SELECT" };
      }
      return { rows: [], command: lower === "commit" ? "COMMIT" : "SELECT" };
    },
    release: () => undefined,
  };
  return { pool: { connect: async () => client } as unknown as pg.Pool, dataQueries };
}

function build(pool: pg.Pool) {
  const app = new Hono<AppEnv>();
  app.use("*", sessionAndRole(pool, config));
  app.route("/", evidenceRoutes(pool));
  return app;
}

const get = (app: Hono<AppEnv>, path: string, withCookie = true) =>
  app.request(path, withCookie ? { headers: { cookie: cookie() } } : {});

const path = (query = "", table = "contacts", id: string = R, field = "email") =>
  `/records/${table}/${id}/fields/${field}/history${query}`;

describe("value history routes (unit)", () => {
  it("EVD-31 bad id, table, field and limit answer 404 and 400 without a query", async () => {
    const { pool, dataQueries } = fakePool("member");
    const app = build(pool);

    const badId = await get(app, path("", "contacts", "nope"));
    const badTable = await get(app, path("", "deals"));
    const badField = await get(app, path("", "contacts", R, "salary"));
    const columnName = await get(app, path("", "contacts", R, "first_name"));
    expect([badId.status, badTable.status, badField.status, columnName.status]).toEqual([404, 404, 404, 404]);
    expect(await badId.json()).toEqual({ error: "not_found" });
    expect(dataQueries).toHaveLength(0);

    const badLimit = await get(app, path("?limit=0"));
    const hugeLimit = await get(app, path("?limit=101"));
    const textLimit = await get(app, path("?limit=abc"));
    expect([badLimit.status, hugeLimit.status, textLimit.status]).toEqual([400, 400, 400]);
    expect(await badLimit.json()).toEqual({ error: "invalid_request" });
    expect(dataQueries).toHaveLength(0);
  });

  it("EVD-30 a malformed cursor answers 400 invalid_cursor without a query", async () => {
    const { pool, dataQueries } = fakePool("member");
    const app = build(pool);
    const enc = (s: string) => Buffer.from(s).toString("base64url");
    const cursors = [
      "not-base64-!!",
      enc("2026-12-09 10:00:00+00|" + randomUUID()),
      enc("2026-12-09T10:00:00.123Z|" + randomUUID()), // three fractional digits, not six
      enc("2026-12-09T10:00:00.123456Z|not-a-uuid"),
      enc("nobar"),
    ];
    for (const cursor of cursors) {
      const res = await get(app, path(`?cursor=${encodeURIComponent(cursor)}`));
      expect([cursor, res.status]).toEqual([cursor, 400]);
      expect(await res.json()).toEqual({ error: "invalid_cursor" });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(dataQueries).toHaveLength(0);
  });

  it("EVD-31 a database failure answers 503 and no session answers 401", async () => {
    const { pool } = fakePool("member", () => new Error("db down: secret quote"));
    const app = build(pool);

    const down = await get(app, path());
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "unavailable" });
    expect(down.headers.get("cache-control")).toBe("no-store");

    const anonymous = await get(app, path(), false);
    expect(anonymous.status).toBe(401);
  });

  it("EVD-32 a viewer reads a history", async () => {
    // the row-level read with data is covered in history.db.test.ts; here the role gate only
    const { pool, dataQueries } = fakePool("viewer");
    const res = await get(build(pool), path());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ items: [], next: null });
    expect(dataQueries.length).toBeGreaterThan(0);
  });
});
