import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import type { ExclusionRuleView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { sessionAndRole } from "../workspaces";
import { exclusionRoutes, pgExclusionStore, type ExclusionStore, type QuoteRemovers } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const wsA = randomUUID();
const wsB = randomUUID();

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

// a pool whose session lookup answers the given role and workspace
function poolFor(role: string, workspaceId: string): pg.Pool {
  const client = {
    query: async (sql: string) => {
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: workspaceId, role }] };
      }
      return { rows: [], command: sql.trim().toLowerCase() === "commit" ? "COMMIT" : "SELECT" };
    },
    release: () => undefined,
  };
  return { connect: async () => client } as unknown as pg.Pool;
}

type Rule = ExclusionRuleView & { workspaceId: string };

const toView = (r: Rule): ExclusionRuleView => ({ id: r.id, kind: r.kind, value: r.value, createdAt: r.createdAt });

// an in-memory store that, like the database, rejects a duplicate with SQLSTATE 23505
function memoryStore(seed: Rule[] = []) {
  const rules = [...seed];
  const calls = { list: 0, add: 0, remove: 0 };
  const store: ExclusionStore = {
    listExclusions: async (workspaceId) => {
      calls.list += 1;
      return rules
        .filter((r) => r.workspaceId === workspaceId)
        .sort((x, y) => y.createdAt.localeCompare(x.createdAt))
        .map(toView);
    },
    addExclusion: async (workspaceId, _actor, input) => {
      calls.add += 1;
      const value = input.value.trim().toLowerCase();
      if (rules.some((r) => r.workspaceId === workspaceId && r.kind === input.kind && r.value === value)) {
        throw Object.assign(new Error("duplicate"), { code: "23505" });
      }
      const rule: Rule = { id: randomUUID(), kind: input.kind, value, createdAt: new Date().toISOString(), workspaceId };
      rules.push(rule);
      return toView(rule);
    },
    removeExclusion: async (workspaceId, _actor, id) => {
      calls.remove += 1;
      const at = rules.findIndex((r) => r.workspaceId === workspaceId && r.id === id);
      if (at < 0) return false;
      rules.splice(at, 1);
      return true;
    },
  };
  return { store, rules, calls };
}

const throwingStore: ExclusionStore = {
  listExclusions: async () => {
    throw new Error("db down");
  },
  addExclusion: async () => {
    throw new Error("db down");
  },
  removeExclusion: async () => {
    throw new Error("db down");
  },
};

function build(role: string, store: ExclusionStore, workspaceId = wsA) {
  const pool = poolFor(role, workspaceId);
  const app = new Hono<AppEnv>();
  app.use("*", sessionAndRole(pool, config));
  app.route("/", exclusionRoutes(pool, store));
  return app;
}

const send = (app: Hono<AppEnv>, method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { cookie: cookie(), "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const rule = (workspaceId: string, value: string, minutesAgo: number, kind: Rule["kind"] = "domain"): Rule => ({
  id: randomUUID(),
  kind,
  value,
  createdAt: new Date(Date.UTC(2026, 11, 1, 12, 0) - minutesAgo * 60_000).toISOString(),
  workspaceId,
});

describe("exclusion routes (fake store)", () => {
  it("CAP-13 a member lists only their workspace's rules", async () => {
    const { store } = memoryStore([
      rule(wsA, "older.test", 30),
      rule(wsA, "newest.test", 1),
      rule(wsB, "other-workspace.test", 5),
      rule(wsA, "middle@x.test", 10, "address"),
    ]);
    const res = await send(build("member", store), "GET", "/capture/exclusions");
    expect(res.status).toBe(200);
    const body = (await res.json()) as ExclusionRuleView[];
    expect(body.map((r) => r.value)).toEqual(["newest.test", "middle@x.test", "older.test"]);
    expect(JSON.stringify(body)).not.toContain("other-workspace");

    const viewer = await send(build("viewer", store), "GET", "/capture/exclusions");
    expect(viewer.status).toBe(200);
  });

  it("CAP-14 a member adds a rule and a viewer cannot", async () => {
    const { store, rules, calls } = memoryStore();
    const created = await send(build("member", store), "POST", "/capture/exclusions", { kind: "domain", value: "Newsletters.Example.com" });
    expect(created.status).toBe(201);
    const body = (await created.json()) as ExclusionRuleView;
    expect(body).toMatchObject({ kind: "domain", value: "newsletters.example.com" });
    expect(typeof body.id).toBe("string");
    expect(rules.map((r) => [r.workspaceId, r.value])).toEqual([[wsA, "newsletters.example.com"]]);

    const listed = (await (await send(build("member", store), "GET", "/capture/exclusions")).json()) as ExclusionRuleView[];
    expect(listed.map((r) => r.id)).toEqual([body.id]);

    const addsBefore = calls.add;
    const denied = await send(build("viewer", store), "POST", "/capture/exclusions", { kind: "domain", value: "x.com" });
    expect(denied.status).toBe(403);
    expect(calls.add).toBe(addsBefore);
    expect(rules.some((r) => r.value === "x.com")).toBe(false);
  });

  it("CAP-14 invalid and duplicate adds are rejected", async () => {
    const { store, rules, calls } = memoryStore([rule(wsA, "example.com", 5)]);
    const app = build("member", store);
    const invalid = [
      { kind: "topic", value: "x" },
      { kind: "domain", value: "a@b.com" },
      { kind: "address", value: "not-an-email" },
      { kind: "label", value: "  " },
      { kind: "label", value: "l".repeat(255) },
    ];
    for (const input of invalid) {
      const res = await send(app, "POST", "/capture/exclusions", input);
      expect(res.status, JSON.stringify(input).slice(0, 40)).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }
    expect(calls.add).toBe(0);
    expect(rules).toHaveLength(1);

    const dup = await send(app, "POST", "/capture/exclusions", { kind: "domain", value: "example.com" });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: "conflict" });
    expect(rules.filter((r) => r.kind === "domain" && r.value === "example.com")).toHaveLength(1);
  });

  it("CAP-15 a member removes an own rule, not another workspace's", async () => {
    const r = rule(wsA, "r.test", 5);
    const s = rule(wsB, "s.test", 5);
    const { store, rules } = memoryStore([r, s]);

    const own = await send(build("member", store), "DELETE", `/capture/exclusions/${r.id}`);
    expect(own.status).toBe(204);
    expect(rules.map((x) => x.id)).toEqual([s.id]);

    const foreign = await send(build("member", store), "DELETE", `/capture/exclusions/${s.id}`);
    expect(foreign.status).toBe(404);
    expect(rules.map((x) => x.id)).toEqual([s.id]);

    const repeat = await send(build("member", store), "DELETE", `/capture/exclusions/${r.id}`);
    expect(repeat.status).toBe(404);

    const t = rule(wsA, "t.test", 5);
    rules.push(t);
    const viewer = await send(build("viewer", store), "DELETE", `/capture/exclusions/${t.id}`);
    expect(viewer.status).toBe(403);
    expect(rules.map((x) => x.id)).toContain(t.id);

    const notUuid = await send(build("member", store), "DELETE", "/capture/exclusions/not-a-uuid");
    expect(notUuid.status).toBe(404);
  });

  it("CAP-75 a failing remover leaves everything in place and logs no mail text", async () => {
    const quote = `secret quote ${randomUUID()}`;
    const sql: string[] = [];
    const row = { id: randomUUID(), source_id: "a@x.test:m1", kind: "address", value: "ann@x.test", created_at: new Date() };
    const client = {
      query: async (text: string) => {
        sql.push(text.trim().toLowerCase());
        return { rows: [row], rowCount: 1, command: "SELECT" };
      },
      release: () => undefined,
    };
    const storePool = { connect: async () => client } as unknown as pg.Pool;
    const failing: QuoteRemovers = {
      evidence: async () => {
        throw new Error(`remover broke on ${quote}`);
      },
      decisions: async () => {
        throw new Error(`remover broke on ${quote}`);
      },
    };
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    try {
      const res = await send(build("member", pgExclusionStore(storePool, failing)), "POST", "/capture/exclusions", {
        kind: "address",
        value: "ann@x.test",
      });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "unavailable" });
      expect(sql).not.toContain("commit");
      expect(sql).toContain("rollback");
      const logged = spies.flatMap((s) => s.mock.calls.flat()).map(String).join("\n");
      expect(logged).not.toContain(quote);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("CAP-16 a store failure answers 503 and changes nothing", async () => {
    const app = build("member", throwingStore);
    const list = await send(app, "GET", "/capture/exclusions");
    const add = await send(app, "POST", "/capture/exclusions", { kind: "domain", value: "example.com" });
    const remove = await send(app, "DELETE", `/capture/exclusions/${randomUUID()}`);
    expect([list.status, add.status, remove.status]).toEqual([503, 503, 503]);
    for (const res of [list, add, remove]) expect(await res.json()).toEqual({ error: "unavailable" });
  });
});
