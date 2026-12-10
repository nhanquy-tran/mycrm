import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../../app";
import { sessionAndRole } from "../workspaces";
import { evidenceRoutes, type EvidenceStore, type EvidenceView } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const wsA = randomUUID();
const wsB = randomUUID();
const R = randomUUID();

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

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

const row = (over: Partial<EvidenceView> = {}): EvidenceView => ({
  id: randomUUID(),
  recordTable: "contacts",
  recordId: R,
  field: "email",
  value: "ana@acme.test",
  sourceType: "message",
  sourceId: "msg-secret-id",
  quote: "reach me at ana@acme.test",
  model: "m1",
  task: "extract-contact",
  confidence: 0.9,
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

type Query = { recordTable: string; recordId: string; field: string };

function build(role: string, store: EvidenceStore, workspaceId = wsA) {
  const pool = poolFor(role, workspaceId);
  const app = new Hono<AppEnv>();
  app.use("*", sessionAndRole(pool, config));
  app.route("/", evidenceRoutes(pool, store));
  return app;
}

const storeOf = (rows: (workspaceId: string, q: Query) => EvidenceView[]) => {
  const listValues = vi.fn(async (workspaceId: string, q: Query) => rows(workspaceId, q));
  const store: EvidenceStore = {
    insertValue: async () => {
      throw new Error("unused");
    },
    listValues,
    recordValue: async () => {
      throw new Error("unused");
    },
    listReviewItems: async () => {
      throw new Error("unused");
    },
    recordPersonEdit: async () => {
      throw new Error("unused");
    },
    getWinningValue: async () => {
      throw new Error("unused");
    },
  };
  return { store, listValues };
};

const get = (app: Hono<AppEnv>, query: string, withCookie = true) =>
  app.request(`/evidence/value?${query}`, withCookie ? { headers: { cookie: cookie() } } : {});

describe("evidence routes (unit)", () => {
  it("EVD-50 the route returns the newest value with its evidence", async () => {
    const newer = row({ confidence: 0.9, quote: "newer quote", model: "m-new", createdAt: "2026-12-02T10:00:00.000Z" });
    const older = row({ confidence: 0.4, quote: "older quote", createdAt: "2026-12-01T10:00:00.000Z" });
    const { store, listValues } = storeOf((_w, q) => (q.field === "email" ? [newer, older] : []));
    const app = build("viewer", store);

    const res = await get(app, `recordTable=contacts&recordId=${R}&field=email`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { value: Record<string, unknown> };
    expect(body.value).toEqual({
      value: newer.value,
      quote: "newer quote",
      quoteRemoved: false,
      model: "m-new",
      task: "extract-contact",
      sourceType: "message",
      confidence: 0.9,
      createdAt: "2026-12-02T10:00:00.000Z",
    });
    expect(typeof body.value.confidence).toBe("number");
    expect(JSON.stringify(body)).not.toContain("msg-secret-id");
    expect(listValues).toHaveBeenCalledWith(wsA, { recordTable: "contacts", recordId: R, field: "email" });

    const none = await get(app, `recordTable=contacts&recordId=${R}&field=phone`);
    expect(none.status).toBe(200);
    expect(await none.json()).toEqual({ value: null });
  });

  it("EVD-51 bad queries answer 400 without a query and a store failure answers 503", async () => {
    const { store, listValues } = storeOf(() => []);
    const app = build("member", store);
    const bad = [
      `recordTable=contacts&recordId=${R}`,
      `recordTable=contacts&recordId=${R}&field=%20%20`,
      `recordTable=deals&recordId=nope&field=email`,
      `recordTable=contacts&recordId=${R}&field=${"x".repeat(101)}`,
    ];
    for (const q of bad) {
      const res = await get(app, q);
      expect([q, res.status]).toEqual([q, 400]);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }
    expect(listValues).not.toHaveBeenCalled();

    const failing = build("member", {
      insertValue: async () => {
        throw new Error("unused");
      },
      listValues: async () => {
        throw new Error("db down: secret quote");
      },
      recordValue: async () => {
        throw new Error("unused");
      },
      listReviewItems: async () => {
        throw new Error("unused");
      },
      recordPersonEdit: async () => {
        throw new Error("unused");
      },
      getWinningValue: async () => {
        throw new Error("unused");
      },
    });
    const down = await get(failing, `recordTable=contacts&recordId=${R}&field=email`);
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "unavailable" });

    const anonymous = await get(app, `recordTable=contacts&recordId=${R}&field=email`, false);
    expect(anonymous.status).toBe(401);
    expect(listValues).not.toHaveBeenCalled();
  });

  it("EVD-52 another workspace's evidence is not returned", async () => {
    const { store, listValues } = storeOf((w) => (w === wsA ? [row({ quote: "A private quote" })] : []));
    const res = await get(build("member", store, wsB), `recordTable=contacts&recordId=${R}&field=email`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: null });
    expect(listValues).toHaveBeenCalledWith(wsB, expect.anything());
    expect(JSON.stringify(listValues.mock.calls)).not.toContain(wsA);
  });
});
