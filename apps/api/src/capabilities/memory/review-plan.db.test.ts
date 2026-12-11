import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { enabled, makeAi, makeProvider, useMemoryDb } from "./extract.kit.test";
import { makeReviewKit, reply } from "./review.kit.test";
import { runPlaybookReviewTick } from "./index";

const hex = (n: number) => randomUUID().replace(/-/g, "").slice(0, n);

/** Wraps a pool so the plan read of the listed workspaces fails, for the route and the job alike. */
function failingPlanPool(real: pg.Pool, failFor: string[]): pg.Pool {
  const wrapClient = (client: pg.PoolClient): pg.PoolClient => {
    let ws = "";
    return new Proxy(client, {
      get(target, prop) {
        if (prop === "query") {
          return (...args: unknown[]) => {
            const first = args[0];
            const text = typeof first === "string" ? first : String((first as { text?: string }).text ?? "");
            const params = args[1];
            if (/set_config\('app\.workspace_id'/.test(text) && Array.isArray(params)) ws = String(params[0]);
            if (failFor.includes(ws) && /\bplan\b[^;]*\bfrom\s+workspaces\b/i.test(text)) return Promise.reject(new Error("plan-read-boom"));
            return (target.query as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        const value: unknown = Reflect.get(target, prop);
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
  };
  return new Proxy(real, {
    get(target, prop) {
      if (prop === "connect") return async () => wrapClient(await target.connect());
      const value: unknown = Reflect.get(target, prop);
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

describe.skipIf(!enabled)("weekly review plan gate (database)", () => {
  const mem = useMemoryDb();
  const users: string[] = [];
  const kit = makeReviewKit(() => mem.pool(), users);

  afterAll(async () => {
    if (users.length) await mem.pool().query("delete from users where id = any($1)", [users]);
  });

  const setPlan = async (ws: string, plan: string) => {
    await mem.pool().query("update workspaces set plan = $2 where id = $1", [ws, plan]);
  };

  it("PLN-25 the route refuses a Free admin", async () => {
    const seeded: Record<string, { object: string; cookie: string; ws: string }> = {};
    for (const plan of ["free", "pro", "team"]) {
      const ws = await mem.newWorkspace();
      await setPlan(ws, plan);
      const fact = await kit.seedFact(ws, await mem.contact(ws), "budget");
      const admin = await kit.addUser(ws, "admin");
      seeded[plan] = { object: fact.object, cookie: admin.cookie, ws };
    }
    const provider = makeProvider(() => reply());
    const app = kit.app(mem.pool(), makeAi(provider));
    const post = (plan: string) => app.request("/playbook/review", { method: "POST", headers: { cookie: seeded[plan]?.cookie ?? "" } });
    const calls = (plan: string) => provider.requests.filter((r) => r.user.includes(seeded[plan]?.object ?? "-")).length;

    const free = await post("free");
    expect(free.status).toBe(403);
    expect(await free.json()).toEqual({ error: "plan_limit" });
    expect(await kit.reviews(seeded.free?.ws ?? "")).toHaveLength(0);
    expect(calls("free")).toBe(0);

    expect((await post("pro")).status).toBe(200);
    expect((await post("team")).status).toBe(200);
    expect(calls("pro")).toBe(1);
    expect(calls("team")).toBe(1);
  });

  it("PLN-25 the job skips Free workspaces without starving paid ones", async () => {
    const lock = await mem.pool().connect();
    await lock.query("select pg_advisory_lock(hashtext('mycrm-global-sweep'))");
    // Free ids sort before the Pro id, so the first tick's 10-workspace listing holds only Free ones
    const free = Array.from({ length: 10 }, () => `00000000-0000-4000-8000-0000${hex(8)}`);
    const pro = `00000000-0000-4000-8000-ffff${hex(8)}`;
    const all = [...free, pro];
    try {
      const objects: Record<string, string> = {};
      for (const ws of all) {
        await mem.pool().query("insert into workspaces (id, name, plan) values ($1, 'Review plan', $2)", [ws, ws === pro ? "pro" : "free"]);
        objects[ws] = (await kit.seedFact(ws, await mem.contact(ws), "budget")).object;
        await kit.setLevel(ws, "suggest");
      }
      const provider = makeProvider(() => reply());
      const ai = makeAi(provider);
      const calls = (ws: string) => provider.requests.filter((r) => r.user.includes(objects[ws] ?? "-")).length;
      const report = () => undefined;

      await runPlaybookReviewTick(mem.pool(), ai, { report });
      for (const ws of free) {
        expect((await kit.reviews(ws))[0]).toMatchObject({ status: "skipped", code: "plan_limit", proposed: 0 });
        expect(calls(ws)).toBe(0);
      }
      expect(await kit.reviews(pro)).toHaveLength(0);

      await runPlaybookReviewTick(mem.pool(), ai, { report });
      expect(calls(pro)).toBe(1);
      expect((await kit.reviews(pro))[0]).toMatchObject({ status: "done" });
      for (const ws of free) expect(calls(ws)).toBe(0);

      const upgraded = free[0] ?? "";
      const before = (await kit.reviews(upgraded))[0];
      await setPlan(upgraded, "pro");
      await runPlaybookReviewTick(mem.pool(), ai, { report });
      expect((await kit.reviews(upgraded))[0]).toEqual(before);
      expect(calls(upgraded)).toBe(0);
    } finally {
      await mem.pool().query("delete from workspaces where id = any($1)", [all]);
      await lock.query("select pg_advisory_unlock(hashtext('mycrm-global-sweep'))");
      lock.release();
    }
  }, 60_000);

  it("PLN-26 plan read failure fails closed", async () => {
    const lock = await mem.pool().connect();
    await lock.query("select pg_advisory_lock(hashtext('mycrm-global-sweep'))");
    const broken = `00000000-0000-4000-8000-1111${hex(8)}`;
    const healthy = `00000000-0000-4000-8000-2222${hex(8)}`;
    try {
      const objects: Record<string, string> = {};
      for (const ws of [broken, healthy]) {
        await mem.pool().query("insert into workspaces (id, name, plan) values ($1, 'Review plan read', 'pro')", [ws]);
        objects[ws] = (await kit.seedFact(ws, await mem.contact(ws), "budget")).object;
        await kit.setLevel(ws, "suggest");
      }
      const admin = await kit.addUser(broken, "admin");
      const provider = makeProvider(() => reply());
      const ai = makeAi(provider);
      const calls = (ws: string) => provider.requests.filter((r) => r.user.includes(objects[ws] ?? "-")).length;
      const failing = failingPlanPool(mem.pool(), [broken]);

      const res = await kit.app(failing, ai).request("/playbook/review", { method: "POST", headers: { cookie: admin.cookie } });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "unavailable" });
      expect(calls(broken)).toBe(0);
      expect(await kit.reviews(broken)).toHaveLength(0);

      const lines: string[] = [];
      await runPlaybookReviewTick(failing, ai, { report: (line) => lines.push(line) });
      expect(calls(broken)).toBe(0);
      expect(await kit.reviews(broken)).toHaveLength(0);
      expect(lines.some((l) => l.includes(broken))).toBe(true);
      expect(lines.join("\n")).not.toContain("plan-read-boom");
      expect(calls(healthy)).toBe(1);
      expect((await kit.reviews(healthy))[0]).toMatchObject({ status: "done" });
    } finally {
      await mem.pool().query("delete from workspaces where id = any($1)", [[broken, healthy]]);
      await lock.query("select pg_advisory_unlock(hashtext('mycrm-global-sweep'))");
      lock.release();
    }
  }, 60_000);
});
