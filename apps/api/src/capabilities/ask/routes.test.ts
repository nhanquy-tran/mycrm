import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type BudgetGate, type ModelProvider } from "@mycrm/ai";
import type { AskAnswerView } from "@mycrm/shared";
import type pg from "pg";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";

const searchRecords = vi.hoisted(() => vi.fn());
const searchFacts = vi.hoisted(() => vi.fn());
const searchReleasedMail = vi.hoisted(() => vi.fn());
const admit = vi.hoisted(() => vi.fn());
vi.mock("../records", async (orig) => ({ ...(await orig<object>()), searchRecords }));
vi.mock("../memory", async (orig) => ({ ...(await orig<object>()), searchFacts }));
vi.mock("../capture", async (orig) => ({ ...(await orig<object>()), searchReleasedMail }));
vi.mock("../decisions", async (orig) => ({ ...(await orig<object>()), admit }));

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const workspaceId = randomUUID();
const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

const statements: string[] = [];
const fakePool = (): pg.Pool => {
  const client = {
    query: async (sql: string) => {
      statements.push(sql);
      return sql.includes("session_lookup")
        ? { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: workspaceId, role: "member" }] }
        : { rows: [], command: "SELECT" };
    },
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
  createApp({ dbReady: async () => true, workspaces: { pool: fakePool(), session: config }, ask: { pool: fakePool(), ai } }).request("/ask", {
    method: "POST",
    headers: { "content-type": "application/json", ...(withCookie ? { cookie: cookie() } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const noteId = randomUUID();

beforeEach(() => {
  statements.length = 0;
  for (const m of [searchRecords, searchFacts, searchReleasedMail, admit]) m.mockReset();
  admit.mockResolvedValue({ decision: "run", level: "do_and_tell", notify: false, reason: "level_do_and_tell" });
  searchRecords.mockResolvedValue([{ kind: "note", id: noteId, title: "Acme note", text: "Acme renewal due in March", rank: 0.9 }]);
  searchFacts.mockResolvedValue([]);
  searchReleasedMail.mockResolvedValue([]);
});

const noWork = () => {
  expect(searchRecords).not.toHaveBeenCalled();
  expect(searchFacts).not.toHaveBeenCalled();
  expect(searchReleasedMail).not.toHaveBeenCalled();
};

describe("ask routes", () => {
  it("ASK-07 bad questions are 400 and no session is 401", async () => {
    const p = provider({ answer: "x", citations: ["S1"] });
    const ai = routerFor(p);

    for (const body of [{}, { question: "  " }, { question: "a".repeat(501) }]) {
      const res = await post(ai, body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_question");
    }
    const unauth = await post(ai, { question: "when is the renewal?" }, false);
    expect(unauth.status).toBe(401);
    expect(p.seen).toHaveLength(0);
    noWork();
  });

  it("ASK-08 a workspace with reads off gets 403 without a search or model call", async () => {
    admit.mockResolvedValue({ decision: "refuse", level: "off", notify: false, reason: "level_off" });
    const p = provider({ answer: "x", citations: ["S1"] });

    const res = await post(routerFor(p), { question: "when is the Acme renewal?" });

    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("ask_not_allowed");
    expect(body.answer).toBeUndefined();
    expect(admit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ workspaceId, actionClass: "read", actor: expect.objectContaining({ kind: "agent" }) }),
    );
    expect(p.seen).toHaveLength(0);
    noWork();

    // suggest has no decision inbox for reads yet: also 403
    admit.mockResolvedValue({ decision: "propose", level: "suggest", notify: false, reason: "level_suggest" });
    const suggested = await post(routerFor(p), { question: "when is the Acme renewal?" });
    expect(suggested.status).toBe(403);
    expect(((await suggested.json()) as { error: string }).error).toBe("ask_not_allowed");
    expect(p.seen).toHaveLength(0);
    noWork();
  });

  it("ASK-08 a search, router or admission failure is 503", async () => {
    const question = { question: "when is the Acme renewal?" };
    const expectUnavailable = async (res: Response) => {
      expect(res.status).toBe(503);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.error).toBe("ask_unavailable");
      expect(body.answer).toBeUndefined();
    };

    searchFacts.mockRejectedValue(new Error("facts store down"));
    const p1 = provider({ answer: "x", citations: ["S1"] });
    await expectUnavailable(await post(routerFor(p1), question));
    expect(p1.seen).toHaveLength(0);

    searchFacts.mockResolvedValue([]);
    const p2 = provider({ answer: "Due in March.", citations: ["S1"] });
    await expectUnavailable(await post(routerFor(p2, deny), question));
    expect(p2.seen).toHaveLength(0);

    admit.mockResolvedValue({ decision: "refuse", level: null, notify: false, reason: "unavailable" });
    searchRecords.mockClear();
    const p3 = provider({ answer: "x", citations: ["S1"] });
    await expectUnavailable(await post(routerFor(p3), question));
    expect(p3.seen).toHaveLength(0);
    expect(searchRecords).not.toHaveBeenCalled();
  });

  it("ASK-09 a member asks and gets a cited answer", async () => {
    const p = provider({ answer: "The Acme renewal is due in March.", citations: ["S1"] });

    const res = await post(routerFor(p), { question: "when is the Acme renewal?" });

    expect(res.status).toBe(200);
    const body = (await res.json()) as AskAnswerView;
    expect(body.status).toBe("answered");
    expect(body.answer).toBe("The Acme renewal is due in March.");
    expect(body.citations).toEqual([{ kind: "note", id: noteId, title: "Acme note" }]);
    expect(statements.filter((s) => /^\s*(insert|update|delete)\b/i.test(s))).toEqual([]);
  });
});
