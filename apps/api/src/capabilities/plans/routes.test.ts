import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import type { AiUsageDeps } from "../ai-usage";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const workspaceId = randomUUID();
const USD = 1_000_000;
const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

const sessionPool = (role: string): pg.Pool => {
  const client = {
    query: async (sql: string) =>
      sql.includes("session_lookup")
        ? { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: workspaceId, role }] }
        : { rows: [], command: "SELECT" },
    release: () => undefined,
  };
  return { connect: async () => client } as unknown as pg.Pool;
};

type Read = "plan" | "levels" | "members" | "ai";

// the four usage reads are told apart by the table they read
const usageDeps = (failing?: Read): { deps: AiUsageDeps; queries: string[] } => {
  const queries: string[] = [];
  const kindOf = (sql: string): Read =>
    sql.includes("ai_budgets") ? "ai" : sql.includes("autonomy_settings") ? "levels" : sql.includes("workspace_members") ? "members" : "plan";
  const client = {
    query: async (sql: string) => {
      queries.push(sql);
      const kind = kindOf(sql);
      if (kind === failing) throw new Error("secret database detail");
      if (kind === "ai") return { rows: [{ month: "2026-12", cap: String(20 * USD), spent: String(4.5 * USD) }] };
      if (kind === "levels") return { rows: [{ action_class: "merge", level: "do_silently" }] };
      if (kind === "members") return { rows: [{ count: 3 }] };
      return { rows: [{ plan: "free" }] };
    },
    release: () => undefined,
  };
  const deps: AiUsageDeps = {
    inWorkspace: (async (_ws: string, fn: (c: pg.PoolClient) => Promise<unknown>) => fn(client as unknown as pg.PoolClient)) as AiUsageDeps["inWorkspace"],
    defaultCapMicroUsd: 25 * USD,
  };
  return { deps, queries };
};

const get = (role: string, plans: AiUsageDeps, withCookie = true) =>
  createApp({ dbReady: async () => true, workspaces: { pool: sessionPool(role), session: config }, plans }).request("/plan", {
    headers: withCookie ? { cookie: cookie() } : {},
  });

describe("plan routes", () => {
  it("PLN-37 a member reads the plan and usage", async () => {
    const { deps } = usageDeps();
    const res = await get("member", deps);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      plan: "free",
      entitlements: { maxDoAndTellClasses: 1, allowDoSilently: false, weeklyMemoryReview: false, auditExport: false },
    });
    expect(Object.keys(body.usage as object).sort()).toEqual(["actionClasses", "aiSpend", "people"]);
  });

  it("PLN-38 viewer and anonymous are refused", async () => {
    const { deps, queries } = usageDeps();
    expect((await get("viewer", deps)).status).toBe(403);
    expect((await get("member", deps, false)).status).toBe(401);
    expect(queries).toEqual([]);
  });

  it("PLN-43 any failed read answers 503", async () => {
    for (const failing of ["plan", "levels", "members", "ai"] as const) {
      const { deps } = usageDeps(failing);
      const res = await get("member", deps);
      const text = await res.text();
      expect([failing, res.status]).toEqual([failing, 503]);
      expect(JSON.parse(text)).toEqual({ error: "unavailable" });
      expect(text).not.toContain("secret database detail");
    }
  });
});
