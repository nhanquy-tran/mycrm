import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../../app";
import { sessionAndRole } from "../workspaces";
import { factsRoutes } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const R = randomUUID();

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

// session lookups succeed; every query that touches the record or facts tables is recorded and answered by `answer`
function fakePool(answer: (sql: string) => Record<string, unknown>[] | Error = () => []) {
  const dataQueries: string[] = [];
  const client = {
    query: async (sql: string) => {
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: randomUUID(), role: "member" }] };
      }
      const lower = sql.trim().toLowerCase();
      if (/\b(facts|contacts|companies|deals|field_values)\b/.test(lower)) {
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
  app.route("/", factsRoutes(pool));
  return app;
}

const get = (app: Hono<AppEnv>, path: string, withCookie = true) =>
  app.request(path, withCookie ? { headers: { cookie: cookie() } } : {});

const path = (query = "", table = "contacts", id: string = R) => `/records/${table}/${id}/facts${query}`;

describe("facts routes (unit)", () => {
  it("MEM-21 an invalid asOf answers 400 and no query ran", async () => {
    const { pool, dataQueries } = fakePool();
    const app = build(pool);

    for (const asOf of ["yesterday", "2026-02-01", "2026-02-01T10:00:00", "2026-02-01T10:00:00+02:00", ""]) {
      const res = await get(app, path(`?asOf=${encodeURIComponent(asOf)}`));
      expect([asOf, res.status]).toEqual([asOf, 400]);
    }
    expect(dataQueries).toHaveLength(0);
  });

  it("MEM-22 status codes for bad id, unknown table, other workspace, no session and database failure", async () => {
    // the fake answers no rows, which is what RLS gives for a record of another workspace
    const { pool, dataQueries } = fakePool();
    const app = build(pool);

    const badId = await get(app, path("", "contacts", "abc"));
    const badTable = await get(app, path("", "tasks"));
    expect([badId.status, badTable.status]).toEqual([404, 404]);
    expect(dataQueries).toHaveLength(0);

    const otherWorkspace = await get(app, path("", "contacts", randomUUID()));
    expect(otherWorkspace.status).toBe(404);

    const anonymous = await get(app, path(), false);
    expect(anonymous.status).toBe(401);

    const failing = fakePool(() => new Error("db down: secret object"));
    const down = await get(build(failing.pool), path());
    expect(down.status).toBe(503);
    expect(JSON.stringify(await down.json())).not.toContain("secret");
  });
});
