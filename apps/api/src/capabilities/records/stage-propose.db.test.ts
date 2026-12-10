import { randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type ModelProvider } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import { createProposal, registerHandler } from "../decisions";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { moveStageFromProposal, proposeStageMoves, runStageProposeTick } from "./index";

const store = vi.hoisted(() => ({ failInsert: false }));

vi.mock("../decisions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../decisions")>();
  return {
    ...actual,
    createProposal: (...args: Parameters<typeof actual.createProposal>) => {
      if (store.failInsert) return Promise.reject(new Error("decisions store down: secret-mail-text"));
      return actual.createProposal(...args);
    },
  };
});

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Req = { task: string; system: string; user: string };
type Reply = string | Error;
type Provider = ModelProvider & { requests: Req[] };

class StoreDownError extends Error {}

const answer = (o: Record<string, unknown>): string => JSON.stringify(o);
const NO = answer({ move: false });
const SNIPPET = "Great news, we are ready to negotiate the Acme rollout terms";
const QUOTE = "ready to negotiate the Acme rollout";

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

describe.skipIf(!enabled)("stage move proposals (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    registerHandler("stage_move", moveStageFromProposal);
  });

  afterAll(async () => {
    store.failInsert = false;
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  const rows = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as Record<string, unknown>[];
  const count = async (table: string, ws: string, where = "true") =>
    Number((await rows(`select count(*)::int as n from ${table} where workspace_id = $1 and (${where})`, [ws]))[0]?.n);

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Stages')", [ws]);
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

  const newStage = async (ws: string, name: string, position: number) =>
    String(
      (await pool.query("insert into pipeline_stages (workspace_id, name, position) values ($1, $2, $3) returning id", [ws, name, position])).rows[0]
        .id,
    );

  const newDeal = async (ws: string, name: string, stage: string | null, contact: string | null) =>
    String(
      (
        await pool.query("insert into deals (workspace_id, name, stage_id, contact_id) values ($1, $2, $3, $4) returning id", [
          ws,
          name,
          stage,
          contact,
        ])
      ).rows[0].id,
    );

  const newContact = async (ws: string, email: string | null = "Ana@Acme.test") =>
    String(
      (await pool.query("insert into contacts (workspace_id, first_name, email) values ($1, 'Ana', $2) returning id", [ws, email])).rows[0].id,
    );

  type Seed = { sender?: string; subject?: string | null; snippet?: string | null; ageMinutes?: number };

  const seedItem = async (ws: string, s: Seed = {}) => {
    const sourceId = `msg-${randomUUID()}`;
    await pool.query(
      `insert into capture_items (workspace_id, source_id, sender, subject, snippet, status, kind, resolve_state, received_at, released_at)
       values ($1, $2, $3, $4, $5, 'released', 'business', 'resolved',
               now() - make_interval(mins => $6::int), now() - make_interval(mins => $6::int))`,
      [
        ws,
        sourceId,
        s.sender ?? '"Ana" <ana@acme.test>',
        s.subject === undefined ? "Next steps" : s.subject,
        s.snippet === undefined ? SNIPPET : s.snippet,
        s.ageMinutes ?? 0,
      ],
    );
    return sourceId;
  };

  // Stages New and Negotiation, one deal in New whose contact is Ana, and one pending-able mail.
  const scene = async (opts: { snippet?: string | null; subject?: string | null } = {}) => {
    const ws = await newWorkspace();
    const member = await newMember(ws);
    const stageNew = await newStage(ws, "New", 0);
    const stageNeg = await newStage(ws, "Negotiation", 1);
    const contact = await newContact(ws);
    const deal = await newDeal(ws, "Acme rollout", stageNew, contact);
    const sourceId = await seedItem(ws, opts);
    const yes = answer({ move: true, stageId: stageNeg, confidence: 0.9, quote: QUOTE });
    return { ws, member, stageNew, stageNeg, contact, deal, sourceId, yes };
  };

  const check = async (ws: string, sourceId: string, deal: string) =>
    (
      await rows("select outcome, error_code from stage_checks where workspace_id = $1 and source_id = $2 and deal_id = $3", [ws, sourceId, deal])
    )[0];
  const proposalsOf = (ws: string) =>
    rows(
      "select id, action_class, status, summary, source_type, source_id, evidence_quote, dedupe_key, payload, reject_reason from proposals where workspace_id = $1",
      [ws],
    );
  const stageOf = async (deal: string) => (await rows("select stage_id from deals where id = $1", [deal]))[0]?.stage_id;

  const call = (method: string, path: string, cookie: string, body?: unknown) =>
    createApp({ dbReady: async () => true, workspaces: { pool, session: sessionConfig } }).request(path, {
      method,
      headers: { cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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

  const withMovePending = async () => {
    const s = await scene();
    const provider = makeProvider(() => s.yes);
    await proposeStageMoves(pool, makeAi(provider), s.ws);
    const proposal = (await proposalsOf(s.ws))[0];
    return { ...s, provider, proposalId: String(proposal?.id) };
  };

  const manualProposal = (ws: string, userId: string, payload: Record<string, unknown>) =>
    withWorkspace(
      pool,
      ws,
      (c) =>
        createProposal(c, {
          actionClass: "stage_move",
          payload,
          summary: "Move a deal",
          sourceType: "message",
          sourceId: `msg-${randomUUID()}`,
          evidenceQuote: "ready to move",
        }),
      { kind: "person", id: userId },
    );

  it("REC-90 the table has forced RLS and the audit trigger, and deleting the mail or the deal removes its rows", async () => {
    const ws = await newWorkspace();
    const contact = await newContact(ws);
    const dealA = await newDeal(ws, "Deal A", null, contact);
    const dealB = await newDeal(ws, "Deal B", null, contact);
    const itemA = await seedItem(ws);
    const itemB = await seedItem(ws);

    const auditBefore = await count("audit_events", ws, "table_name = 'stage_checks'");
    await pool.query(
      "insert into stage_checks (workspace_id, source_id, deal_id, outcome) values ($1, $2, $3, 'none'), ($1, $4, $5, 'none')",
      [ws, itemA, dealA, itemB, dealB],
    );
    expect(await count("audit_events", ws, "table_name = 'stage_checks'")).toBeGreaterThan(auditBefore);

    const cat = (
      await rows("select relrowsecurity as rls, relforcerowsecurity as forced from pg_class where oid = 'public.stage_checks'::regclass")
    )[0];
    expect(cat).toEqual({ rls: true, forced: true });
    const trigger = await rows(
      "select 1 from pg_trigger where tgrelid = 'public.stage_checks'::regclass and tgname not like 'RI_%' and pg_get_triggerdef(oid) ilike '%audit_row_change%'",
    );
    expect(trigger.length).toBeGreaterThan(0);

    await pool.query("delete from capture_items where workspace_id = $1 and source_id = $2", [ws, itemA]);
    expect(await check(ws, itemA, dealA)).toBeUndefined();
    await pool.query("delete from deals where id = $1", [dealB]);
    expect(await check(ws, itemB, dealB)).toBeUndefined();
    expect(await count("stage_checks", ws)).toBe(0);
  });

  it("REC-90 two concurrent sweeps claim a pair once", async () => {
    const s = await scene();
    const provider = makeProvider(async () => {
      await new Promise((r) => setTimeout(r, 100));
      return s.yes;
    });
    const ai = makeAi(provider);

    await Promise.all([proposeStageMoves(pool, ai, s.ws), proposeStageMoves(pool, ai, s.ws)]);

    expect(await count("stage_checks", s.ws)).toBe(1);
    expect(provider.requests).toHaveLength(1);
    expect((await proposalsOf(s.ws)).length).toBeLessThanOrEqual(1);
  });

  it("REC-92 a mail yields one proposal with the sentence and a rerun adds nothing", async () => {
    const s = await scene();
    const provider = makeProvider(() => s.yes);
    const ai = makeAi(provider);

    await proposeStageMoves(pool, ai, s.ws);
    await proposeStageMoves(pool, ai, s.ws);

    const proposals = await proposalsOf(s.ws);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      action_class: "stage_move",
      status: "pending",
      source_type: "message",
      source_id: s.sourceId,
      evidence_quote: QUOTE,
      dedupe_key: `stage.propose:${s.sourceId}:${s.deal}`,
    });
    const summary = String(proposals[0]?.summary);
    for (const part of ["Acme rollout", "New", "Negotiation"]) expect(summary).toContain(part);
    expect(SNIPPET).toContain(String(proposals[0]?.evidence_quote));
    expect(proposals[0]?.payload).toMatchObject({ kind: "stage.move", dealId: s.deal, fromStageId: s.stageNew, toStageId: s.stageNeg });
    expect(await check(s.ws, s.sourceId, s.deal)).toMatchObject({ outcome: "proposed" });
    expect(provider.requests).toHaveLength(1);
    expect(await stageOf(s.deal)).toBe(s.stageNew);
  });

  it("REC-93 unusable answers and empty text leave no proposal", async () => {
    const ws = await newWorkspace();
    const stageNew = await newStage(ws, "New", 0);
    const stageNeg = await newStage(ws, "Negotiation", 1);
    const otherStage = await newStage(await newWorkspace(), "Foreign", 0);
    const contact = await newContact(ws);
    const deal = await newDeal(ws, "Acme rollout", stageNew, contact);
    const noContact = await newDeal(ws, "Orphan deal", stageNew, null);
    const noEmail = await newDeal(ws, "Mute deal", stageNew, await newContact(ws, "  "));

    const markers = ["m-no", "m-foreign", "m-current", "m-low", "m-fake"] as const;
    const ids: string[] = [];
    for (const m of markers) ids.push(await seedItem(ws, { snippet: `${m} we are ready to negotiate the terms` }));
    const empty = await seedItem(ws, { subject: null, snippet: "   " });
    const real = "ready to negotiate the terms";
    const provider = makeProvider((req) => {
      if (req.user.includes("m-no")) return NO;
      if (req.user.includes("m-foreign")) return answer({ move: true, stageId: otherStage, confidence: 0.9, quote: real });
      if (req.user.includes("m-current")) return answer({ move: true, stageId: stageNew, confidence: 0.9, quote: real });
      if (req.user.includes("m-low")) return answer({ move: true, stageId: stageNeg, confidence: 0.69, quote: real });
      return answer({ move: true, stageId: stageNeg, confidence: 0.9, quote: "this sentence is not in the mail" });
    });

    await proposeStageMoves(pool, makeAi(provider), ws);

    expect(await proposalsOf(ws)).toHaveLength(0);
    for (const id of [...ids, empty]) expect(await check(ws, id, deal), id).toMatchObject({ outcome: "none" });
    expect(await count("stage_checks", ws, "outcome = 'none'")).toBe(6);
    expect(await count("stage_checks", ws, `deal_id = any(array['${noContact}', '${noEmail}']::uuid[])`)).toBe(0);
    expect(provider.requests).toHaveLength(5);
  });

  it("REC-94 a stage_move level of off or a failing admission read makes no call", async () => {
    const off = await scene();
    await pool.query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'stage_move', 'off')", [off.ws]);
    const offProvider = makeProvider(() => off.yes);
    await proposeStageMoves(pool, makeAi(offProvider), off.ws);
    expect(offProvider.requests).toHaveLength(0);
    expect(await count("stage_checks", off.ws)).toBe(0);
    expect(await proposalsOf(off.ws)).toHaveLength(0);

    await pool.query("delete from autonomy_settings where workspace_id = $1", [off.ws]);
    await proposeStageMoves(pool, makeAi(offProvider), off.ws);
    expect(offProvider.requests).toHaveLength(1);
    expect(await proposalsOf(off.ws)).toHaveLength(1);
    expect(await check(off.ws, off.sourceId, off.deal)).toMatchObject({ outcome: "proposed" });

    const broken = await scene();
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
    const brokenProvider = makeProvider(() => broken.yes);
    await proposeStageMoves(failingPool, makeAi(brokenProvider), broken.ws);
    expect(brokenProvider.requests).toHaveLength(0);
    expect(await count("stage_checks", broken.ws)).toBe(0);
    expect(await proposalsOf(broken.ws)).toHaveLength(0);

    await proposeStageMoves(pool, makeAi(brokenProvider), broken.ws);
    expect(brokenProvider.requests).toHaveLength(1);
    expect(await proposalsOf(broken.ws)).toHaveLength(1);
  });

  it("REC-95 approving moves the deal and records who decided", async () => {
    const s = await withMovePending();

    const res = await call("POST", `/proposals/${s.proposalId}/approve`, s.member.cookie);

    expect(res.status).toBe(200);
    expect((await proposalsOf(s.ws))[0]).toMatchObject({ status: "done" });
    expect(await stageOf(s.deal)).toBe(s.stageNeg);
    const edit = await rows("select value, edited_by from person_edits where record_id = $1 and field = 'stageId'", [s.deal]);
    expect(edit).toEqual([{ value: s.stageNeg, edited_by: s.member.user }]);
    const audit = await rows(
      "select actor_kind, actor_id from audit_events where workspace_id = $1 and table_name = 'deals' and operation = 'update' and row_id = $2",
      [s.ws, s.deal],
    );
    expect(audit.length).toBeGreaterThan(0);
    for (const a of audit) expect(a).toEqual({ actor_kind: "person", actor_id: s.member.user });
  });

  it("REC-96 a moved deal, a deleted stage or deal and an unknown kind change nothing", async () => {
    const s = await scene();
    const won = await newStage(s.ws, "Won", 2);
    const temp = await newStage(s.ws, "Temp", 3);
    const dealB = await newDeal(s.ws, "Deal B", s.stageNew, s.contact);
    const dealC = await newDeal(s.ws, "Deal C", s.stageNew, s.contact);
    const dealD = await newDeal(s.ws, "Deal D", s.stageNew, s.contact);
    const move = (deal: string, to: string) => ({ kind: "stage.move", dealId: deal, fromStageId: s.stageNew, toStageId: to });

    const moved = await manualProposal(s.ws, s.member.user, move(s.deal, s.stageNeg));
    const noStage = await manualProposal(s.ws, s.member.user, move(dealB, temp));
    const noDeal = await manualProposal(s.ws, s.member.user, move(dealC, s.stageNeg));
    const other = await manualProposal(s.ws, s.member.user, { kind: "other", dealId: dealD });

    const patched = await call("PATCH", `/records/deals/${s.deal}`, s.member.cookie, { stageId: won });
    expect(patched.status).toBe(200);
    await pool.query("delete from pipeline_stages where id = $1", [temp]);
    await pool.query("delete from deals where id = $1", [dealC]);

    const rMoved = await call("POST", `/proposals/${moved.id}/approve`, s.member.cookie);
    const rStage = await call("POST", `/proposals/${noStage.id}/approve`, s.member.cookie);
    const rDeal = await call("POST", `/proposals/${noDeal.id}/approve`, s.member.cookie);
    const rOther = await call("POST", `/proposals/${other.id}/approve`, s.member.cookie);

    expect(rMoved.status).toBe(409);
    expect(await rMoved.json()).toMatchObject({ error: "stale", reason: "stage-changed" });
    expect(rStage.status).toBe(409);
    expect(await rStage.json()).toMatchObject({ error: "stale", reason: "stage-deleted" });
    expect(rDeal.status).toBe(409);
    expect(await rDeal.json()).toMatchObject({ error: "stale", reason: "deal-deleted" });
    expect(rOther.status).toBe(503);
    expect(await rOther.json()).toMatchObject({ error: "handler_failed" });

    const byId = new Map((await proposalsOf(s.ws)).map((p) => [String(p.id), p]));
    expect(byId.get(moved.id)).toMatchObject({ status: "rejected", reject_reason: "stage-changed" });
    expect(byId.get(noStage.id)).toMatchObject({ status: "rejected", reject_reason: "stage-deleted" });
    expect(byId.get(noDeal.id)).toMatchObject({ status: "rejected", reject_reason: "deal-deleted" });
    expect(byId.get(other.id)).toMatchObject({ status: "pending" });
    expect(await stageOf(s.deal)).toBe(won);
    expect(await stageOf(dealB)).toBe(s.stageNew);
    expect(await stageOf(dealD)).toBe(s.stageNew);
  });

  it("REC-97 a provider failure and a failing proposal insert leave no proposal and no retry", async () => {
    const ws = await newWorkspace();
    const stageNew = await newStage(ws, "New", 0);
    const stageNeg = await newStage(ws, "Negotiation", 1);
    const deal = await newDeal(ws, "Acme rollout", stageNew, await newContact(ws));
    const first = await seedItem(ws, { subject: "secret-subject-one", snippet: "secret-mail-one we are ready to negotiate", ageMinutes: 2 });
    const second = await seedItem(ws, { subject: "secret-subject-two", snippet: "secret-mail-two we are ready to negotiate", ageMinutes: 1 });
    const provider = makeProvider((req) =>
      req.user.includes("secret-mail-one")
        ? new Error("provider down: secret-mail-one")
        : answer({ move: true, stageId: stageNeg, confidence: 0.9, quote: "we are ready to negotiate" }),
    );
    const ai = makeAi(provider);
    const lines: string[] = [];
    const logged = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void lines.push(a.join(" ")));

    store.failInsert = true;
    try {
      await proposeStageMoves(pool, ai, ws, { report: (l: string) => lines.push(l) });
      const requestsAfterFirstRun = provider.requests.length;
      await proposeStageMoves(pool, ai, ws, { report: (l: string) => lines.push(l) });
      expect(provider.requests).toHaveLength(requestsAfterFirstRun);
    } finally {
      store.failInsert = false;
      logged.mockRestore();
    }

    expect(await proposalsOf(ws)).toHaveLength(0);
    expect(await check(ws, first, deal)).toEqual({ outcome: "failed", error_code: "provider_error" });
    expect(await check(ws, second, deal)).toEqual({ outcome: "failed", error_code: "store_error" });
    expect(provider.requests).toHaveLength(2);
    for (const l of lines) expect(l).not.toMatch(/secret/);
    for (const r of await rows("select error_code from stage_checks where workspace_id = $1", [ws])) expect(String(r.error_code)).not.toMatch(/secret/);
  });

  it("REC-98 another workspace and no workspace see nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const seedCheck = async (ws: string) => {
      const deal = await newDeal(ws, "Iso deal", null, null);
      const sourceId = await seedItem(ws);
      return String(
        (
          await pool.query("insert into stage_checks (workspace_id, source_id, deal_id, outcome) values ($1, $2, $3, 'none') returning id", [
            ws,
            sourceId,
            deal,
          ])
        ).rows[0].id,
      );
    };
    const aCheck = await seedCheck(a);
    const bCheck = await seedCheck(b);
    const bDeal = String((await rows("select deal_id from stage_checks where id = $1", [bCheck]))[0]?.deal_id);

    const seen = await asApp(a, "select id from stage_checks");
    expect(seen.rows.map((r) => r.id)).toEqual([aCheck]);
    const updated = await asApp(a, "update stage_checks set outcome = 'failed' where id = $1", [bCheck]);
    expect(updated.rowCount).toBe(0);

    const c = await openApp(a);
    try {
      const foreign = await seedItem(b);
      await expect(
        c.query("insert into stage_checks (workspace_id, source_id, deal_id, outcome) values ($1, $2, $3, 'none')", [b, foreign, bDeal]),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }

    expect((await asApp(null, "select id from stage_checks")).rows).toHaveLength(0);
    expect((await rows("select outcome from stage_checks where id = $1", [bCheck]))[0]).toEqual({ outcome: "none" });
  });

  it("REC-99 the 50-pair limit and old mail are respected and a failing workspace is skipped", async () => {
    const lock = await pool.connect();
    try {
      await lock.query("select pg_advisory_lock(hashtext('mycrm-global-sweep'))");
      const a = await newWorkspace();
      const b = await newWorkspace();
      const stageNew = await newStage(a, "New", 0);
      await newStage(a, "Negotiation", 1);
      const deal = await newDeal(a, "Acme rollout", stageNew, await newContact(a));
      const recent: string[] = [];
      for (let i = 1; i <= 60; i++) recent.push(await seedItem(a, { ageMinutes: i })); // newest first: ages 1..60 minutes
      const old = await seedItem(a, { ageMinutes: 8 * 24 * 60 }); // 8 days > the 7-day window
      const provider = makeProvider(() => NO);
      const lines: string[] = [];
      const visited: string[] = [];

      await runStageProposeTick({
        pool,
        ai: makeAi(provider),
        report: (line: string) => lines.push(line),
        listWorkspaces: () => Promise.resolve([b, a]),
        propose: (p, ai, ws, opts) => {
          visited.push(ws);
          if (ws === b) return Promise.reject(new StoreDownError("secret mail text"));
          return proposeStageMoves(p, ai, ws, opts);
        },
      });

      expect(visited).toEqual([b, a]);
      expect(provider.requests).toHaveLength(50);
      expect(await count("stage_checks", a)).toBe(50);
      for (const id of recent.slice(0, 50)) expect(await check(a, id, deal), id).toMatchObject({ outcome: "none" });
      for (const id of [...recent.slice(50), old]) expect(await check(a, id, deal), id).toBeUndefined();
      expect(lines.some((l) => l.includes("StoreDownError"))).toBe(true);
      for (const l of lines) expect(l).not.toContain("secret mail text");
    } finally {
      await lock.query("select pg_advisory_unlock(hashtext('mycrm-global-sweep'))").catch(() => undefined);
      lock.release();
    }
  }, 60_000); // waits for the shared sweep lock while another file holds it
});
