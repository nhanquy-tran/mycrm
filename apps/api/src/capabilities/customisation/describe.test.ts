import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { AiError, AiRouter, AiResult } from "@mycrm/ai";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { fieldDesign } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const ws = randomUUID();
const SENTENCE = "Track the renewal date on deals";

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

type Opts = { role?: string; tenant?: string | null; adminCheck?: "ok" | "fail"; failInsert?: boolean };

// a store call is any query that is not session handling or transaction control
const buildStore = (opts: Opts = {}) => {
  const calls: string[] = [];
  const inserts: string[] = [];
  const client = {
    query: async (sql: string) => {
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: ws, role: opts.role ?? "admin" }] };
      }
      const s = sql.trim().toLowerCase();
      if (/^(begin|commit|rollback)\b/.test(s) || s.includes("set_config") || s.startsWith("set ") || s.startsWith("reset ")) {
        return { rows: [], command: s.toUpperCase() };
      }
      calls.push(sql);
      if (opts.adminCheck === "fail" && s.includes("autonomy_settings")) throw new Error("db.internal.example down");
      if (s.includes("autonomy_settings")) {
        return { rows: [{ tenant: opts.tenant === undefined ? ws : opts.tenant, role: opts.role ?? "admin", level: null }] };
      }
      if (s.includes("insert into proposals")) {
        inserts.push(sql);
        if (opts.failInsert) throw new Error("connection refused: db.internal.example:5432 password=hunter2");
        return { rows: [{ id: randomUUID(), workspace_id: ws, action_class: "settings", payload: {}, status: "pending" }], rowCount: 1 };
      }
      if (/count\(/.test(s)) return { rows: [{ n: 0, count: 0, c: 0 }], rowCount: 1 };
      return { rows: [], rowCount: 0, command: "SELECT" };
    },
    release: () => undefined,
  };
  return { pool: { connect: async () => client } as unknown as pg.Pool, calls, inserts };
};

const draft = { object: "deals", key: "renewal_date", label: "Renewal date", type: "date", choices: null };

const buildRouter = (result: (() => AiResult<unknown>) | null) => {
  let runs = 0;
  const ai: AiRouter = {
    run: async () => {
      runs += 1;
      if (!result) throw new Error("router should not be called");
      return result() as never;
    },
  };
  return { ai, runs: () => runs };
};

const okResult = (): AiResult<unknown> => ({ ok: true, output: draft, callId: randomUUID(), provider: "fake", model: "m", tier: "mid" });
const failResult = (error: AiError) => (): AiResult<unknown> => ({ ok: false, error, callId: null });

const post = (store: ReturnType<typeof buildStore>, ai: AiRouter | undefined, body: unknown, withCookie = true) =>
  createApp({
    dbReady: async () => true,
    workspaces: { pool: store.pool, session: config },
    ...(ai ? { customisation: { ai } } : {}),
  }).request("/customisation/fields/describe", {
    method: "POST",
    headers: { ...(withCookie ? { cookie: cookie() } : {}), "content-type": "application/json" },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });

describe("describe a field (unit)", () => {
  it("CUS-20 the task declaration and its output validator", () => {
    expect(fieldDesign.name).toBe("field-design");
    expect(fieldDesign.tier).toBe("mid");
    expect(fieldDesign.essential).toBe(false);
    expect(fieldDesign.autonomy).toBe("settings");
    expect(fieldDesign.egress.dataClasses).toEqual(["workspace_settings"]);

    const first = fieldDesign.output({ object: "deals", key: " Renewal_Date ", label: "Renewal date", type: "date", workspace_id: "x" });
    expect(first).toEqual({
      ok: true,
      value: { object: "deals", key: "renewal_date", label: "Renewal date", type: "date", choices: null },
    });
    const second = fieldDesign.output({ object: "deals", key: "plan", label: "Plan", type: "choice", choices: ["basic", "pro"] });
    expect(second).toMatchObject({ ok: true, value: { type: "choice", choices: ["basic", "pro"] } });
    expect(fieldDesign.output({ object: "tasks", key: "x", label: "X", type: "text" }).ok).toBe(false);
  });

  it("CUS-22 bad bodies make no model call", async () => {
    const router = buildRouter(okResult);
    const store = buildStore();
    for (const body of [undefined, { sentence: 5 }, { sentence: "   " }, { sentence: "a".repeat(501) }]) {
      const res = await post(store, router.ai, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_request" });
    }
    expect(router.runs()).toBe(0);
    expect(store.calls).toEqual([]);

    await post(store, router.ai, { sentence: "a".repeat(500) });
    expect(router.runs()).toBe(1);
  });

  it("CUS-23 viewers, members and anonymous callers are refused first", async () => {
    const router = buildRouter(null);
    for (const role of ["viewer", "member"]) {
      const store = buildStore({ role });
      expect((await post(store, router.ai, { sentence: SENTENCE })).status, role).toBe(403);
      expect(store.calls, role).toEqual([]);
    }
    const anon = buildStore();
    expect((await post(anon, router.ai, { sentence: SENTENCE }, false)).status).toBe(401);
    expect(anon.calls).toEqual([]);
    expect(router.runs()).toBe(0);
  });

  it("CUS-26 each failure answers 503 or 403 and stores nothing", async () => {
    const expectBody = async (res: Response, status: number, error: string) => {
      expect(res.status).toBe(status);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ error });
      expect(text).not.toMatch(/hunter2|db\.internal|connection refused|5432|renewal date|fake/i);
    };

    for (const error of ["provider_error", "cap_reached", "record_failed", "input_invalid", "budget_unavailable"] as const) {
      const store = buildStore();
      await expectBody(await post(store, buildRouter(failResult(error)).ai, { sentence: SENTENCE }), 503, "unavailable");
      expect(store.inserts, error).toEqual([]);
    }

    const noRouter = buildStore();
    await expectBody(await post(noRouter, undefined, { sentence: SENTENCE }), 503, "unavailable");
    expect(noRouter.inserts).toEqual([]);

    const unavailable = buildStore({ adminCheck: "fail" });
    await expectBody(await post(unavailable, buildRouter(okResult).ai, { sentence: SENTENCE }), 503, "unavailable");
    expect(unavailable.inserts).toEqual([]);

    const mismatch = buildStore({ tenant: randomUUID() });
    await expectBody(await post(mismatch, buildRouter(okResult).ai, { sentence: SENTENCE }), 403, "admission_refused");
    expect(mismatch.inserts).toEqual([]);

    const failing = buildStore({ failInsert: true });
    await expectBody(await post(failing, buildRouter(okResult).ai, { sentence: SENTENCE }), 503, "unavailable");
  });
});
