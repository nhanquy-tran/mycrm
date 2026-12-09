import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../../app";
import { sessionAndRole } from "../workspaces";
import { customisationRoutes } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const ws = randomUUID();
const recordId = randomUUID();
const definitionId = randomUUID();

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

// every query that is not session handling or transaction control counts as a store call
const build = (role: string, failing = false) => {
  const calls: string[] = [];
  const client = {
    query: async (sql: string) => {
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: ws, role }] };
      }
      const s = sql.trim().toLowerCase();
      if (/^(begin|commit|rollback)\b/.test(s) || s.includes("set_config") || s.startsWith("set ") || s.startsWith("reset ")) {
        return { rows: [], command: s.toUpperCase() };
      }
      calls.push(sql);
      if (failing) throw new Error("connection refused: db.internal.example:5432 password=hunter2");
      return { rows: [], rowCount: 0, command: "SELECT" };
    },
    release: () => undefined,
  };
  const pool = { connect: async () => client } as unknown as pg.Pool;
  const app = new Hono<AppEnv>();
  app.use("*", sessionAndRole(pool, config));
  app.route("/", customisationRoutes(pool));
  return { app, calls };
};

type Call = { name: string; method: string; path: string; body?: unknown };
const calls: Call[] = [
  { name: "create", method: "POST", path: "/customisation/fields", body: { object: "contacts", key: "tier", label: "Tier", type: "text" } },
  { name: "delete", method: "DELETE", path: `/customisation/fields/${definitionId}`, body: { confirmKey: "tier" } },
  { name: "set", method: "PUT", path: `/customisation/values/contacts/${recordId}/tier`, body: { value: "gold" } },
  { name: "list", method: "GET", path: "/customisation/fields?object=contacts" },
  { name: "read", method: "GET", path: `/customisation/values/contacts/${recordId}` },
];

const send = (app: Hono<AppEnv>, c: Call, withCookie = true) =>
  app.request(c.path, {
    method: c.method,
    headers: { ...(withCookie ? { cookie: cookie() } : {}), "content-type": "application/json" },
    ...(c.body === undefined ? {} : { body: JSON.stringify(c.body) }),
  });

const call = (name: string): Call => {
  const found = calls.find((c) => c.name === name);
  if (!found) throw new Error(name);
  return found;
};

describe("customisation routes (unit)", () => {
  it("CUS-03 each role gets the right answer", async () => {
    const viewer = build("viewer");
    for (const name of ["create", "delete", "set"]) expect((await send(viewer.app, call(name))).status, `viewer ${name}`).toBe(403);
    expect(viewer.calls).toEqual([]);

    const member = build("member");
    for (const name of ["create", "delete"]) expect((await send(member.app, call(name))).status, `member ${name}`).toBe(403);
    expect(member.calls).toEqual([]);

    for (const role of ["viewer", "member", "admin"]) {
      const { app } = build(role);
      for (const name of ["list", "read"]) expect((await send(app, call(name))).status, `${role} ${name}`).not.toBe(403);
    }

    const anon = build("admin");
    for (const c of calls) expect((await send(anon.app, c, false)).status, `no session ${c.name}`).toBe(401);
    expect(anon.calls).toEqual([]);

    const admin = build("admin");
    expect((await send(admin.app, call("create"))).status).not.toBe(403);
    expect((await send(build("member").app, call("set"))).status).not.toBe(403);
  });

  it("CUS-09 a failing store answers 503", async () => {
    for (const [role, name] of [["admin", "create"], ["admin", "delete"], ["member", "set"], ["admin", "list"]] as const) {
      const { app, calls: made } = build(role, true);
      const res = await send(app, call(name));
      expect(res.status, name).toBe(503);
      const text = await res.text();
      expect(JSON.parse(text), name).toMatchObject({ error: "unavailable" });
      expect(text, name).not.toMatch(/hunter2|db\.internal|connection refused|5432/);
      expect(made.length, name).toBeGreaterThan(0);
    }
  });
});
