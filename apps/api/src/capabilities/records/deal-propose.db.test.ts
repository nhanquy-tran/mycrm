import { randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type ModelProvider } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createProposal, registerHandler } from "../decisions";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { createDealFromProposal, proposeDeals, runDealProposeTick } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Req = { task: string; system: string; user: string };
type Reply = string | Error;
type Provider = ModelProvider & { requests: Req[] };

class StoreDownError extends Error {}

const answer = (o: Record<string, unknown>): string => JSON.stringify(o);
const NO = answer({ deal: false });
const SNIPPET = "We would like to start the Acme rollout next month";
const QUOTE = "start the Acme rollout";
const YES = answer({ deal: true, name: "Acme rollout", amount: 12000, quote: QUOTE });

function makeProvider(reply: (req: Req, n: number) => Reply | Promise<Reply>): Provider {
  const requests: Req[] = [];
  return {
    id: "fake",
    host: "fake.invalid",
    requests,
    modelFor: (tier) => `fake-${tier}`,
    complete: async (req) => {
      requests.push({ task: req.task, system: req.system, user: req.user });
      const out = await reply(requests[requests.length - 1] as Req, requests.length);
      if (out instanceof Error) throw out;
      return { text: out, model: req.model, usage, costMicroUsd: 0 };
    },
  };
}

const makeAi = (provider: ModelProvider): AiRouter =>
  createAiRouter({
    resolveProvider: () => Promise.resolve(provider),
    budgetGate: { check: (_ws, task) => Promise.resolve({ allow: true, tier: task.tier }) },
    recorders: [],
  });

describe.skipIf(!enabled)("deal proposals (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    registerHandler("record_create", createDealFromProposal);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Deals')", [ws]);
    return ws;
  };

  const newMember = async (ws: string) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, sessionConfig));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const newContact = async (ws: string, email = "ana@acme.test") => {
    const company = String(
      (await pool.query("insert into companies (workspace_id, name) values ($1, 'Acme') returning id", [ws])).rows[0].id,
    );
    const contact = String(
      (
        await pool.query(
          "insert into contacts (workspace_id, first_name, email, company_id) values ($1, 'Ana', $2, $3) returning id",
          [ws, email, company],
        )
      ).rows[0].id,
    );
    return { company, contact };
  };

  type Seed = { sender?: string; subject?: string | null; snippet?: string | null; ageMinutes?: number };

  const seedItem = async (ws: string, s: Seed = {}) => {
    const sourceId = `msg-${randomUUID()}`;
    await pool.query(
      `insert into capture_items (workspace_id, source_id, sender, subject, snippet, status, kind, resolve_state, received_at, released_at)
       values ($1, $2, $3, $4, $5, 'released', 'business', 'resolved',
               now() - make_interval(mins => $6::int), now() - make_interval(mins => $6::int))`,
      [ws, sourceId, s.sender ?? "ana@acme.test", s.subject === undefined ? "Next month" : s.subject, s.snippet === undefined ? SNIPPET : s.snippet, s.ageMinutes ?? 0],
    );
    return sourceId;
  };

  const rows = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as Record<string, unknown>[];
  const count = async (table: string, ws: string, where = "true") =>
    Number((await rows(`select count(*)::int as n from ${table} where workspace_id = $1 and (${where})`, [ws]))[0]?.n);
  const thread = async (ws: string, sourceId: string) =>
    (await rows("select state, attempts, last_error from deal_threads where workspace_id = $1 and source_id = $2", [ws, sourceId]))[0];
  const proposalsOf = (ws: string) =>
    rows("select id, action_class, status, summary, source_type, source_id, evidence_quote, dedupe_key, payload, reject_reason from proposals where workspace_id = $1", [ws]);

  const call = (method: string, path: string, cookie: string) =>
    createApp({ dbReady: async () => true, workspaces: { pool, session: sessionConfig } }).request(path, {
      method,
      headers: { cookie, "content-type": "application/json" },
    });

  const openApp = async (ws: string | null) => {
    const c = await pool.connect();
    await c.query("begin");
    await c.query("set local role mycrm_app");
    if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
    await c.query("select set_config('app.actor_kind', 'system', true)");
    return c;
  };

  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await openApp(ws);
    try {
      const r = await c.query(sql, params);
      return { rows: r.rows as Record<string, unknown>[], rowCount: r.rowCount ?? 0 };
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  // A workspace with Ana at Acme, one deal-like mail and one pending proposal made by the sweep (REC-82).
  const proposed = async () => {
    const ws = await newWorkspace();
    const member = await newMember(ws);
    const ids = await newContact(ws);
    const sourceId = await seedItem(ws);
    const provider = makeProvider(() => YES);
    await proposeDeals(pool, makeAi(provider), ws);
    const proposal = (await proposalsOf(ws))[0];
    return { ws, member, ...ids, sourceId, provider, proposalId: String(proposal?.id) };
  };

  it("REC-80 the table has forced RLS and the audit trigger, and a purge removes its rows", async () => {
    const ws = await newWorkspace();
    await newContact(ws);
    const sourceId = await seedItem(ws);
    await proposeDeals(pool, makeAi(makeProvider(() => NO)), ws);
    expect(await thread(ws, sourceId)).toMatchObject({ state: "none" });

    const cat = (
      await rows("select relrowsecurity as rls, relforcerowsecurity as forced from pg_class where oid = 'public.deal_threads'::regclass")
    )[0];
    expect(cat).toEqual({ rls: true, forced: true });
    const trigger = await rows(
      "select 1 from pg_trigger where tgrelid = 'public.deal_threads'::regclass and tgname not like 'RI_%' and pg_get_triggerdef(oid) ilike '%audit_row_change%'",
    );
    expect(trigger.length).toBeGreaterThan(0);
    const audited = await count("audit_events", ws, "table_name = 'deal_threads'");
    expect(audited).toBeGreaterThan(0);

    await pool.query("delete from capture_items where workspace_id = $1 and source_id = $2", [ws, sourceId]);
    expect(await thread(ws, sourceId)).toBeUndefined();
  });

  it("REC-80 two concurrent claims of one thread leave one row", async () => {
    const ws = await newWorkspace();
    await newContact(ws);
    const sourceId = await seedItem(ws);
    const provider = makeProvider(async () => {
      await new Promise((r) => setTimeout(r, 100));
      return YES;
    });
    const ai = makeAi(provider);

    await Promise.all([proposeDeals(pool, ai, ws), proposeDeals(pool, ai, ws)]);

    expect(await count("deal_threads", ws, `source_id = '${sourceId}'`)).toBe(1);
    expect(provider.requests).toHaveLength(1);
    expect(await proposalsOf(ws)).toHaveLength(1);
    expect(await thread(ws, sourceId)).toMatchObject({ state: "proposed" });
  });

  it("REC-82 a thread yields one proposal and a rerun adds nothing", async () => {
    const ws = await newWorkspace();
    const { contact, company } = await newContact(ws);
    const sourceId = await seedItem(ws);
    const provider = makeProvider(() => YES);
    const ai = makeAi(provider);

    await proposeDeals(pool, ai, ws);
    await proposeDeals(pool, ai, ws);

    const proposals = await proposalsOf(ws);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      action_class: "record_create",
      status: "pending",
      source_type: "message",
      source_id: sourceId,
      evidence_quote: QUOTE,
      dedupe_key: `deal.propose:${sourceId}`,
    });
    expect(String(proposals[0]?.summary)).toContain("Acme rollout");
    expect(proposals[0]?.payload).toMatchObject({ kind: "deal.create", name: "Acme rollout", contactId: contact, companyId: company });
    expect(SNIPPET).toContain(String(proposals[0]?.evidence_quote));
    expect(await thread(ws, sourceId)).toMatchObject({ state: "proposed" });
    expect(provider.requests).toHaveLength(1);
    expect(await count("deals", ws)).toBe(0);
  });

  it("REC-83 a no, a made-up quote, no contact and empty text leave no proposal", async () => {
    const ws = await newWorkspace();
    await newContact(ws);
    const saysNo = await seedItem(ws, { snippet: "Just saying hello there" });
    const madeUp = await seedItem(ws, { snippet: "Budget is approved for the Beta project" });
    const stranger = await seedItem(ws, { sender: "nobody@unknown.test", snippet: "Let us start the Gamma rollout" });
    const empty = await seedItem(ws, { subject: null, snippet: null });
    const provider = makeProvider((req) => {
      if (req.user.includes("saying hello")) return NO;
      if (req.user.includes("Beta project")) return answer({ deal: true, name: "Beta", quote: "this sentence is not in the mail" });
      return YES;
    });

    await proposeDeals(pool, makeAi(provider), ws);

    expect(await proposalsOf(ws)).toHaveLength(0);
    for (const id of [saysNo, madeUp, stranger, empty]) expect(await thread(ws, id), id).toMatchObject({ state: "none" });
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests.some((r) => r.user.includes("saying hello"))).toBe(true);
    expect(provider.requests.some((r) => r.user.includes("Beta project"))).toBe(true);
  });

  it("REC-83 a record_create level of off or a failing admission read makes no call", async () => {
    const off = await newWorkspace();
    await newContact(off);
    const offItem = await seedItem(off);
    await pool.query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'record_create', 'off')", [off]);
    const offProvider = makeProvider(() => YES);
    await proposeDeals(pool, makeAi(offProvider), off);
    expect(offProvider.requests).toHaveLength(0);
    expect(await count("deal_threads", off)).toBe(0);
    expect(await proposalsOf(off)).toHaveLength(0);

    await pool.query("delete from autonomy_settings where workspace_id = $1", [off]);
    await proposeDeals(pool, makeAi(offProvider), off);
    expect(offProvider.requests).toHaveLength(1);
    expect(await proposalsOf(off)).toHaveLength(1);
    expect(await thread(off, offItem)).toMatchObject({ state: "proposed" });

    const broken = await newWorkspace();
    await newContact(broken);
    await seedItem(broken);
    const failingPool = {
      connect: async () => {
        const client = await pool.connect();
        return new Proxy(client, {
          get(target, prop) {
            if (prop === "query") {
              return (sql: unknown, ...rest: unknown[]) =>
                typeof sql === "string" && sql.includes("autonomy_settings")
                  ? Promise.reject(new Error("admission read failed"))
                  : (target.query as (...a: unknown[]) => Promise<unknown>)(sql, ...rest);
            }
            const value = Reflect.get(target, prop) as unknown;
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      },
    } as unknown as pg.Pool;
    const brokenProvider = makeProvider(() => YES);
    await proposeDeals(failingPool, makeAi(brokenProvider), broken);
    expect(brokenProvider.requests).toHaveLength(0);
    expect(await count("deal_threads", broken)).toBe(0);
    expect(await proposalsOf(broken)).toHaveLength(0);

    await proposeDeals(pool, makeAi(brokenProvider), broken);
    expect(brokenProvider.requests).toHaveLength(1);
    expect(await proposalsOf(broken)).toHaveLength(1);
  });

  it("REC-84 approving creates the linked deal", async () => {
    const { ws, member, contact, company, proposalId } = await proposed();

    const res = await call("POST", `/proposals/${proposalId}/approve`, member.cookie);

    expect(res.status).toBe(200);
    expect((await proposalsOf(ws))[0]).toMatchObject({ status: "done" });
    const deals = await rows("select id, name, contact_id, company_id, stage_id, amount from deals where workspace_id = $1", [ws]);
    expect(deals).toHaveLength(1);
    expect(deals[0]).toMatchObject({ name: "Acme rollout", contact_id: contact, company_id: company, stage_id: null, amount: null });
    const audit = await rows(
      "select actor_kind, actor_id from audit_events where workspace_id = $1 and table_name = 'deals' and operation = 'insert' and row_id = $2",
      [ws, String(deals[0]?.id)],
    );
    expect(audit).toEqual([{ actor_kind: "person", actor_id: member.user }]);
  });

  it("REC-84 a deleted contact makes the proposal stale and an unknown kind creates nothing", async () => {
    const { ws, member, contact, proposalId } = await proposed();
    await pool.query("delete from contacts where workspace_id = $1 and id = $2", [ws, contact]);
    const other = await withWorkspace(
      pool,
      ws,
      (c) =>
        createProposal(c, {
          actionClass: "record_create",
          payload: { kind: "other" },
          summary: "Something else",
          sourceType: "message",
          sourceId: `msg-${randomUUID()}`,
          evidenceQuote: "something else",
        }),
      { kind: "person", id: member.user },
    );

    const stale = await call("POST", `/proposals/${proposalId}/approve`, member.cookie);
    const unknown = await call("POST", `/proposals/${other.id}/approve`, member.cookie);

    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "stale", reason: "contact-deleted" });
    expect(unknown.status).toBe(503);
    expect(await unknown.json()).toMatchObject({ error: "handler_failed" });
    const byId = new Map((await proposalsOf(ws)).map((p) => [String(p.id), p]));
    expect(byId.get(proposalId)).toMatchObject({ status: "rejected", reject_reason: "contact-deleted" });
    expect(byId.get(other.id)).toMatchObject({ status: "pending" });
    expect(await count("deals", ws)).toBe(0);
  });

  it("REC-85 failures count attempts and the third ends the thread", async () => {
    const ws = await newWorkspace();
    await newContact(ws);
    const sourceId = await seedItem(ws, { snippet: "secret-mail-text about the Acme rollout" });
    const provider = makeProvider(() => new Error("provider down: secret-mail-text"));
    const ai = makeAi(provider);
    const age = () =>
      pool.query("update deal_threads set updated_at = now() - interval '6 minutes' where workspace_id = $1 and source_id = $2", [ws, sourceId]);

    await proposeDeals(pool, ai, ws);
    expect(await thread(ws, sourceId)).toMatchObject({ state: "claimed", attempts: 1 });
    await proposeDeals(pool, ai, ws); // the claim is younger than 5 minutes: not taken again
    expect(provider.requests).toHaveLength(1);

    await age();
    await proposeDeals(pool, ai, ws);
    expect(await thread(ws, sourceId)).toMatchObject({ state: "claimed", attempts: 2 });

    await age();
    await proposeDeals(pool, ai, ws);
    const failed = await thread(ws, sourceId);
    expect(failed).toMatchObject({ state: "failed", attempts: 3 });
    expect(String(failed?.last_error)).toMatch(/^[a-z_]+$/);
    expect(String(failed?.last_error)).not.toContain("secret");
    expect(provider.requests).toHaveLength(3);

    await age();
    await proposeDeals(pool, ai, ws);
    expect(provider.requests).toHaveLength(3);
    expect(await proposalsOf(ws)).toHaveLength(0);
  });

  it("REC-86 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const seedThread = async (ws: string) => {
      const sourceId = await seedItem(ws);
      return String(
        (await pool.query("insert into deal_threads (workspace_id, source_id, state) values ($1, $2, 'none') returning id", [ws, sourceId]))
          .rows[0].id,
      );
    };
    const aThread = await seedThread(a);
    const bThread = await seedThread(b);
    const bSource = String((await rows("select source_id from deal_threads where id = $1", [bThread]))[0]?.source_id);

    const seen = await asApp(a, "select id from deal_threads");
    expect(seen.rows.map((r) => r.id)).toEqual([aThread]);
    const updated = await asApp(a, "update deal_threads set state = 'failed' where id = $1", [bThread]);
    expect(updated.rowCount).toBe(0);

    const c = await openApp(a);
    try {
      await expect(
        c.query("insert into deal_threads (workspace_id, source_id, state) values ($1, $2, 'none')", [b, `x-${randomUUID()}`]),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }

    expect((await asApp(null, "select id from deal_threads")).rows).toHaveLength(0);
    expect((await rows("select state from deal_threads where id = $1", [bThread]))[0]).toEqual({ state: "none" });
    expect(bSource).not.toBe("");
  });

  it("REC-87 rejecting a proposal does not bring it back", async () => {
    const { ws, member, proposalId, provider } = await proposed();

    const res = await call("POST", `/proposals/${proposalId}/reject`, member.cookie);
    expect(res.status).toBe(200);
    await proposeDeals(pool, makeAi(provider), ws);

    const proposals = await proposalsOf(ws);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ status: "rejected" });
    expect(await count("deals", ws)).toBe(0);
    expect(provider.requests).toHaveLength(1);
  });

  it("REC-88 old mail and the 50 limit are respected and a failing workspace is skipped", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await newContact(a);
    const recent: string[] = [];
    for (let i = 1; i <= 60; i++) recent.push(await seedItem(a, { ageMinutes: i })); // newest first: ages 1..60 minutes
    const old = await seedItem(a, { ageMinutes: 8 * 24 * 60 });
    const provider = makeProvider(() => NO);
    const lines: string[] = [];
    const visited: string[] = [];

    await runDealProposeTick({
      pool,
      ai: makeAi(provider),
      report: (line: string) => lines.push(line),
      listWorkspaces: () => Promise.resolve([b, a]),
      propose: (p, ai, ws, opts) => {
        visited.push(ws);
        if (ws === b) return Promise.reject(new StoreDownError("secret mail text"));
        return proposeDeals(p, ai, ws, opts);
      },
    });

    expect(visited).toEqual([b, a]);
    expect(provider.requests).toHaveLength(50);
    expect(await count("deal_threads", a)).toBe(50);
    for (const id of recent.slice(0, 50)) expect(await thread(a, id), id).toMatchObject({ state: "none" });
    for (const id of [...recent.slice(50), old]) expect(await thread(a, id), id).toBeUndefined();
    expect(lines.some((l) => l.includes("StoreDownError"))).toBe(true);
    for (const l of lines) expect(l).not.toContain("secret mail text");
  });
});
