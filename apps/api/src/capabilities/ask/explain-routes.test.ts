import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type BudgetGate, type ModelProvider } from "@mycrm/ai";
import type { ExplainTotalView } from "@mycrm/shared";
import type pg from "pg";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";

const listTotalDeals = vi.hoisted(() => vi.fn());
const admit = vi.hoisted(() => vi.fn());
vi.mock("../records", async (orig) => ({ ...(await orig<object>()), listTotalDeals }));
vi.mock("../decisions", async (orig) => ({ ...(await orig<object>()), admit }));

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const workspaceId = randomUUID();
const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

const fakePool = (): pg.Pool => {
  const client = {
    query: async (sql: string) =>
      sql.includes("session_lookup")
        ? { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: workspaceId, role: "member" }] }
        : { rows: [], command: "SELECT" },
    release: () => undefined,
  };
  return { connect: async () => client } as unknown as pg.Pool;
};

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const allow: BudgetGate = { check: (_ws, t) => Promise.resolve({ allow: true, tier: t.tier }) };
const deny: BudgetGate = { check: () => Promise.resolve({ allow: false }) } as unknown as BudgetGate;

function provider(reply: unknown) {
  const seen: string[] = [];
  const p: ModelProvider & { seen: string[] } = {
    id: "fake",
    host: "fake.invalid",
    modelFor: (tier) => `fake-${tier}`,
    seen,
    complete: (req) => {
      seen.push(req.user);
      return Promise.resolve({ text: JSON.stringify(reply), model: req.model, usage, costMicroUsd: 0 });
    },
  };
  return p;
}

const routerFor = (p: ModelProvider, gate: BudgetGate = allow): AiRouter =>
  createAiRouter({ resolveProvider: () => Promise.resolve(p), budgetGate: gate, recorders: [] });

const post = (ai: AiRouter, body: unknown, withCookie = true) =>
  createApp({ dbReady: async () => true, workspaces: { pool: fakePool(), session: config }, ask: { pool: fakePool(), ai } }).request(
    "/ask/explain-total",
    {
      method: "POST",
      headers: { "content-type": "application/json", ...(withCookie ? { cookie: cookie() } : {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
  );

const d1 = { id: randomUUID(), name: "Acme renewal", amount: "1000.00" };
const d2 = { id: randomUUID(), name: "Birch upgrade", amount: "250.50" };

beforeEach(() => {
  for (const m of [listTotalDeals, admit]) m.mockReset();
  admit.mockResolvedValue({ decision: "run", level: "do_and_tell", notify: false, reason: "level_do_and_tell" });
  listTotalDeals.mockResolvedValue({ total: "1250.50", count: 2, truncated: false, deals: [d1, d2] });
});

const expectError = async (res: Response, status: number, error: string) => {
  expect(res.status).toBe(status);
  const body = (await res.json()) as Record<string, unknown>;
  expect(body.error).toBe(error);
  expect(body.explanation).toBeUndefined();
  expect(body.deals).toBeUndefined();
};

describe("explain total routes", () => {
  it("ASK-25 reads off gives 403 and nothing is queried", async () => {
    const p = provider({ explanation: "x", citations: ["D1"] });

    admit.mockResolvedValue({ decision: "refuse", level: "off", notify: false, reason: "level_off" });
    await expectError(await post(routerFor(p), {}), 403, "ask_not_allowed");
    expect(admit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ workspaceId, actionClass: "read", actor: expect.objectContaining({ kind: "agent" }) }),
    );

    admit.mockResolvedValue({ decision: "refuse", level: null, notify: false, reason: "unavailable" });
    await expectError(await post(routerFor(p), {}), 503, "ask_unavailable");

    expect(listTotalDeals).not.toHaveBeenCalled();
    expect(p.seen).toHaveLength(0);
  });

  it("ASK-26 bad scopes are rejected before any query", async () => {
    const p = provider({ explanation: "x", citations: ["D1"] });
    const ai = routerFor(p);

    expect((await post(ai, {}, false)).status).toBe(401);
    await expectError(await post(ai, "nope"), 400, "invalid_scope");
    await expectError(await post(ai, { stageId: "abc" }), 400, "invalid_scope");
    await expectError(await post(ai, { stageId: null }), 400, "invalid_scope");
    expect(listTotalDeals).not.toHaveBeenCalled();

    // an unknown stage and another workspace's stage look the same: the stage lookup finds nothing
    listTotalDeals.mockResolvedValue(null);
    await expectError(await post(ai, { stageId: randomUUID() }), 404, "stage_not_found");
    await expectError(await post(ai, { stageId: randomUUID() }), 404, "stage_not_found");
    expect(p.seen).toHaveLength(0);
  });

  it("ASK-27 a query or router failure is 503", async () => {
    listTotalDeals.mockRejectedValue(new Error("deals store down"));
    const p1 = provider({ explanation: "x", citations: ["D1"] });
    await expectError(await post(routerFor(p1), {}), 503, "ask_unavailable");
    expect(p1.seen).toHaveLength(0);

    listTotalDeals.mockResolvedValue({ total: "1250.50", count: 2, truncated: false, deals: [d1, d2] });
    const p2 = provider({ explanation: "x", citations: ["D1"] });
    await expectError(await post(routerFor(p2, deny), {}), 503, "ask_unavailable");
    expect(p2.seen).toHaveLength(0);
  });

  it("ASK-28 a member explains a stage total", async () => {
    const stageId = randomUUID();
    const p = provider({ explanation: "The Acme renewal is the biggest part.", citations: ["D1"] });

    const res = await post(routerFor(p), { stageId });

    expect(res.status).toBe(200);
    const body = (await res.json()) as ExplainTotalView;
    expect(body.status).toBe("explained");
    expect(body.total).toBe("1250.50");
    expect(body.count).toBe(2);
    expect(body.truncated).toBe(false);
    expect(body.deals).toEqual([d1, d2]);
    expect(body.explanation).toBe("The Acme renewal is the biggest part.");
    expect(body.citations).toEqual([{ id: d1.id, name: d1.name }]);
    expect(listTotalDeals).toHaveBeenCalledWith(expect.anything(), stageId, 50);
  });
});
