import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { removeQuotesForSources } from "../evidence";
import { withWorkspace } from "../workspaces";
import { listFactsPage } from "./facts-read";
import { enabled, makeAi, makeProvider, useMemoryDb, wrapped } from "./extract.kit.test";
import { makeGatedProvider, makeReviewKit, reply, weekStart } from "./review.kit.test";
import { runPlaybookReview, runPlaybookReviewTick } from "./index";
import { claimReview } from "./review";

const SYSTEM = { kind: "system" as const, id: null };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!enabled)("weekly playbook review (database)", () => {
  const mem = useMemoryDb();
  const users: string[] = [];
  const kit = makeReviewKit(() => mem.pool(), users);

  afterAll(async () => {
    if (users.length) await mem.pool().query("delete from users where id = any($1)", [users]);
  });

  // the review needs Pro or Team (PLN-25)
  const proWorkspace = async (): Promise<string> => {
    const ws = await mem.newWorkspace();
    await mem.pool().query("update workspaces set plan = 'pro' where id = $1", [ws]);
    return ws;
  };

  const asApp = async <T>(ws: string | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> => {
    const c = await mem.pool().connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      const out = await fn(c);
      await c.query("commit");
      return out;
    } catch (e) {
      await c.query("rollback");
      throw e;
    } finally {
      c.release();
    }
  };

  it("MEM-51 valid changes become proposals and invalid ones are dropped", async () => {
    const ws = await proWorkspace();
    const c = await mem.contact(ws);
    const mail = ["budget", "timeline", "channel"].map((p) => `mail text ${p} ${randomUUID()}`);
    const fresh = [
      await kit.seedFact(ws, c, "budget", { object: mail[0] ?? "" }),
      await kit.seedFact(ws, c, "timeline", { object: mail[1] ?? "" }),
      await kit.seedFact(ws, c, "channel", { object: mail[2] ?? "" }),
    ];
    const old = await kit.seedFact(ws, c, "old", { daysAgo: 8 }); // recorded eight days ago: outside the 7-day window
    const corrected = await kit.seedFact(ws, c, "corrected", { retired: true });
    const ids = fresh.map((f) => f.id);
    const provider = makeProvider(() =>
      reply(
        { section: "approach", body: "Lead with a short call", factIds: [ids[0] ?? ""] },
        { section: "pricing", body: "Charge more", factIds: [ids[1] ?? ""] },
        { section: "audience", body: "Dentists", factIds: [randomUUID()] },
        { section: "stages", body: "   ", factIds: [ids[2] ?? ""] },
      ),
    );
    await kit.setLevel(ws, "suggest");

    await runPlaybookReview(mem.pool(), makeAi(provider), { workspaceId: ws, actor: SYSTEM });

    expect(provider.requests).toHaveLength(1);
    const req = provider.requests[0];
    expect(req?.task).toBe("memory.review");
    const data = wrapped(req?.user ?? "");
    for (const f of fresh) expect(data).toContain(f.id);
    for (const text of mail) expect(data).toContain(text);
    for (const f of [old, corrected]) expect(data).not.toContain(f.id);
    expect(req?.system ?? "").not.toContain(mail[0]);
    expect((req?.user ?? "").replace(/<data>[\s\S]*<\/data>/, "")).not.toContain(mail[0]);
    expect(await kit.proposals(ws)).toHaveLength(1);
    expect((await kit.reviews(ws))[0]).toMatchObject({ status: "done", proposed: 1 });
  });

  it("CAP-70 removal nulls the quote, keeps the value and is idempotent", async () => {
    const ws = await proWorkspace();
    const c = await mem.contact(ws);
    const f = await kit.seedFact(ws, c, "budget");
    const sourceId = String(
      (await mem.pool().query("select source_id from field_values where workspace_id = $1 and quote = $2", [ws, f.quote])).rows[0]?.source_id,
    );
    await kit.setLevel(ws, "suggest");

    await withWorkspace(mem.pool(), ws, (client) => removeQuotesForSources(client, [sourceId]), SYSTEM);

    const page = await listFactsPage(mem.pool(), ws, { subjectType: "contacts", subjectId: c });
    const entry = page.items.find((e) => e.id === f.id);
    expect(entry).toMatchObject({ object: f.object, source: "ai", quote: null });

    const provider = makeProvider(() => reply({ section: "approach", body: "Lead with a short call", factIds: [f.id] }));
    await runPlaybookReview(mem.pool(), makeAi(provider), { workspaceId: ws, actor: SYSTEM });

    expect(await kit.proposals(ws)).toHaveLength(0);
  });

  it("MEM-51 a week without facts makes no model call", async () => {
    const ws = await proWorkspace();
    const c = await mem.contact(ws);
    await kit.seedFact(ws, c, "budget", { daysAgo: 8 });
    await kit.setLevel(ws, "suggest");
    const provider = makeProvider(() => reply());

    await runPlaybookReview(mem.pool(), makeAi(provider), { workspaceId: ws, actor: SYSTEM });

    expect(provider.requests).toHaveLength(0);
    expect(await kit.proposals(ws)).toHaveLength(0);
    expect((await kit.reviews(ws))[0]).toMatchObject({ status: "done", proposed: 0 });
  });

  it("MEM-52 a change waits as a proposal with evidence and a repeat adds nothing", async () => {
    const ws = await proWorkspace();
    const c = await mem.contact(ws);
    const f = await kit.seedFact(ws, c, "budget");
    await kit.seedPlaybook(ws, "approach", 2, "Old approach");
    await kit.setLevel(ws, "suggest");
    const body = `Lead with a short call ${randomUUID()}`;
    const provider = makeProvider(() => reply({ section: "approach", body, factIds: [f.id] }));
    const ai = makeAi(provider);

    await runPlaybookReview(mem.pool(), ai, { workspaceId: ws, actor: SYSTEM });
    await runPlaybookReview(mem.pool(), ai, { workspaceId: ws, actor: { kind: "person", id: (await kit.addUser(ws, "admin")).user } });

    const rows = await kit.proposals(ws);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "pending",
      action_class: "settings",
      evidence_quote: f.quote,
      source_type: "message",
      dedupe_key: `memory.review:${weekStart()}:approach`,
    });
    expect(String(rows[0]?.summary)).toContain(body);
    expect(rows[0]?.payload).toMatchObject({ kind: "memory.playbook", section: "approach", body, baseVersion: 2 }); // current version 2
    expect((await kit.playbook(ws, "approach")).map((v) => v.version)).toEqual([2]);
  });

  it("MEM-52 a settings class that is off stops the review before the model call", async () => {
    const ws = await proWorkspace();
    const c = await mem.contact(ws);
    const f = await kit.seedFact(ws, c, "budget");
    const provider = makeProvider(() => reply({ section: "approach", body: "x", factIds: [f.id] }));

    await runPlaybookReview(mem.pool(), makeAi(provider), { workspaceId: ws, actor: SYSTEM });

    expect(provider.requests).toHaveLength(0);
    expect(await kit.proposals(ws)).toHaveLength(0);
    expect((await kit.reviews(ws))[0]).toMatchObject({ status: "skipped", code: "not_admitted" });
  });

  it("MEM-54 two concurrent ticks review a workspace once", async () => {
    const lock = await mem.pool().connect();
    await lock.query("select pg_advisory_lock(hashtext('mycrm-global-sweep'))");
    try {
      // ids sort first so the 10-workspace listing reaches them whatever else is in the database
      const mk = async () => {
        const ws = `00000000-${randomUUID().slice(9)}`;
        await mem.pool().query("insert into workspaces (id, name, plan) values ($1, 'Tick', 'pro')", [ws]);
        return ws;
      };
      const [a, b, cc, d] = [await mk(), await mk(), await mk(), await mk()];
      try {
        const facts: Record<string, string> = {};
        for (const ws of [a, b, cc, d]) {
          facts[ws] = (await kit.seedFact(ws, await mem.contact(ws), "budget")).id;
          await kit.setLevel(ws, "suggest");
        }
        await kit.insertReview(cc, { status: "done", attempts: 1, startedMinutesAgo: 30, finishedMinutesAgo: 29 });
        await kit.insertReview(d, { status: "running", attempts: 1, startedMinutesAgo: 11 });
        const provider = makeProvider(() => reply());
        const ai = makeAi(provider);
        const calls = (ws: string) => provider.requests.filter((r) => r.user.includes(facts[ws] ?? "-")).length;

        const listed = await asApp(null, async (client) => (await client.query("select * from list_review_workspaces($1::date)", [weekStart()])).rows);
        const ids = listed.map((r) => Object.values(r)[0] as string);
        expect(ids.length).toBeLessThanOrEqual(10);
        for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
        expect(ids).toEqual(expect.arrayContaining([a, b, d]));
        expect(ids).not.toContain(cc);
        expect(Object.keys(listed[0] ?? {})).toHaveLength(1);
        const acl = String((await mem.pool().query("select proacl::text as acl from pg_proc where proname = 'list_review_workspaces'")).rows[0]?.acl);
        expect(acl).not.toMatch(/(^\{|,)=X\//); // no grant to public

        await Promise.all([runPlaybookReviewTick(mem.pool(), ai), runPlaybookReviewTick(mem.pool(), ai)]);
        for (const ws of [a, b, d]) {
          expect(await kit.reviews(ws)).toHaveLength(1);
          expect(calls(ws)).toBe(1);
        }
        await runPlaybookReviewTick(mem.pool(), ai);
        for (const ws of [a, b, d]) expect(calls(ws)).toBe(1);
        expect(calls(cc)).toBe(0);

        const before = (await kit.reviews(cc))[0];
        const claimed = await withWorkspace(mem.pool(), cc, (client) => claimReview(client, { workspaceId: cc, weekStart: weekStart(), mode: "job" }), SYSTEM);
        expect(claimed).toBeNull();
        expect((await kit.reviews(cc))[0]).toEqual(before);
      } finally {
        await mem.pool().query("delete from workspaces where id = any($1)", [[a, b, cc, d]]);
      }
    } finally {
      await lock.query("select pg_advisory_unlock(hashtext('mycrm-global-sweep'))");
      lock.release();
    }
  }, 30_000);

  it("MEM-55 the route runs for admins and refuses others", async () => {
    const ws = await proWorkspace();
    const c = await mem.contact(ws);
    const f = await kit.seedFact(ws, c, "budget");
    const admin = await kit.addUser(ws, "admin");
    const member = await kit.addUser(ws, "member");
    const viewer = await kit.addUser(ws, "viewer");
    const provider = makeProvider(() => reply({ section: "audience", body: `Dentists ${randomUUID()}`, factIds: [f.id] }));
    const app = kit.app(mem.pool(), makeAi(provider));
    const post = (cookie: string | null) => app.request("/playbook/review", { method: "POST", headers: cookie ? { cookie } : {} });

    expect((await post(member.cookie)).status).toBe(403);
    expect((await post(viewer.cookie)).status).toBe(403);
    expect((await post(null)).status).toBe(401);
    expect(provider.requests).toHaveLength(0);

    const ok = await post(admin.cookie); // settings is at its default (off): an admin's run is admitted anyway
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: "done", proposed: 1 });

    await mem.pool().query("update memory_reviews set status = 'running', started_at = now() where workspace_id = $1", [ws]);
    const again = await post(admin.cookie);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: "already_running" });
    expect(provider.requests).toHaveLength(1);
  });

  it("MEM-56 a failing provider stores no proposal and a closed budget skips", async () => {
    const ws = await proWorkspace();
    const c = await mem.contact(ws);
    const f = await kit.seedFact(ws, c, "budget");
    const admin = await kit.addUser(ws, "admin");
    await kit.setLevel(ws, "suggest");
    const gated = makeGatedProvider("fail");
    const ai = makeAi(gated);

    const run = runPlaybookReview(mem.pool(), ai, { workspaceId: ws, actor: SYSTEM }).then(
      (r) => JSON.stringify(r),
      (e: unknown) => String(e),
    );
    for (let i = 0; i < 100 && gated.requests.length === 0; i += 1) await sleep(50);
    expect(gated.requests).toHaveLength(1);
    const during = await kit.app(mem.pool(), ai).request("/playbook/review", { method: "POST", headers: { cookie: admin.cookie } });
    expect(during.status).toBe(409);
    expect(await during.json()).toMatchObject({ error: "already_running" });
    gated.release();
    const outcome = await run;

    const failed = (await kit.reviews(ws))[0];
    expect(failed).toMatchObject({ status: "failed", code: "provider_error", attempts: 1 });
    expect(await kit.proposals(ws)).toHaveLength(0);

    const ws2 = await proWorkspace();
    const f2 = await kit.seedFact(ws2, await mem.contact(ws2), "budget");
    await kit.setLevel(ws2, "suggest");
    const closed = makeProvider(() => reply());
    const outcome2 = await runPlaybookReview(mem.pool(), makeAi(closed, { open: false }), { workspaceId: ws2, actor: SYSTEM }).then(
      (r) => JSON.stringify(r),
      (e: unknown) => String(e),
    );
    expect(closed.requests).toHaveLength(0);
    expect((await kit.reviews(ws2))[0]).toMatchObject({ status: "skipped", code: "cap_reached" });
    expect(await kit.proposals(ws2)).toHaveLength(0);

    for (const text of [outcome, outcome2, JSON.stringify(await kit.reviews(ws)), JSON.stringify(await kit.reviews(ws2))]) {
      expect(text).not.toContain(f.object);
      expect(text).not.toContain(f.quote);
      expect(text).not.toContain(f2.object);
    }
  }, 30_000);

  it("MEM-57 another workspace and no tenant see and change nothing", async () => {
    const a = await proWorkspace();
    const b = await proWorkspace();
    const fa = await kit.seedFact(a, await mem.contact(a), "budget");
    const fb = await kit.seedFact(b, await mem.contact(b), "budget");
    await kit.setLevel(a, "suggest");
    await kit.insertReview(b, { status: "done", attempts: 1, startedMinutesAgo: 30, finishedMinutesAgo: 29 });
    const provider = makeProvider(() => reply());

    await runPlaybookReview(mem.pool(), makeAi(provider), { workspaceId: a, actor: SYSTEM });

    const data = wrapped(provider.requests[0]?.user ?? "");
    expect(data).toContain(fa.id);
    expect(data).not.toContain(fb.id);
    expect(data).not.toContain(fb.object);
    expect(await asApp(b, async (c) => (await c.query("select 1 from memory_reviews where workspace_id = $1", [a])).rows)).toHaveLength(0);
    const touched = await asApp(b, async (c) => (await c.query("update memory_reviews set status = 'failed' where workspace_id = $1", [a])).rowCount);
    expect(touched).toBe(0);
    expect((await kit.reviews(a))[0]).toMatchObject({ status: "done" });
    expect(await asApp(null, async (c) => (await c.query("select 1 from memory_reviews")).rows)).toHaveLength(0);
    await expect(
      asApp(null, (c) => c.query("insert into memory_reviews (workspace_id, week_start, status, attempts) values ($1, $2, 'running', 1)", [a, "2020-01-06"])),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
