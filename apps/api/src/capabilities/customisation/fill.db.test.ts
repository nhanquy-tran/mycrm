import { randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type BudgetGate, type ModelProvider, type ProviderRequest } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createProposal, registerHandler } from "../decisions";
import { evidenceTx } from "../evidence";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { settingsHandler } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const allow: BudgetGate = { check: (_ws, t) => Promise.resolve({ allow: true, tier: t.tier }) };
const NONE = { value: null, quote: null, confidence: 0 };

// the fake model reads "Retail<n>" from the mail; a field labelled Hobby never finds anything
const industryReply = (req: ProviderRequest): unknown => {
  if ((req.system + req.user).includes("Hobby")) return NONE;
  const m = /Retail\d+/.exec(req.user);
  return m ? { value: m[0], quote: `industry is ${m[0]}`, confidence: 0.9 } : NONE;
};

type RouterOpts = { gate?: BudgetGate; reply?: (req: ProviderRequest, n: number) => unknown };

function fakeRouter(opts: RouterOpts = {}) {
  const seen: ProviderRequest[] = [];
  const provider: ModelProvider = {
    id: "fake",
    host: "fake.invalid",
    modelFor: (tier) => `fake-${tier}`,
    complete: (req) => {
      seen.push(req);
      const reply = (opts.reply ?? industryReply)(req, seen.length);
      return Promise.resolve({ text: JSON.stringify(reply), model: req.model, usage, costMicroUsd: 0 });
    },
  };
  const ai: AiRouter = createAiRouter({ resolveProvider: async () => provider, budgetGate: opts.gate ?? allow, recorders: [] });
  return { ai, seen };
}

// closes on the second check (or throws), counting every check
function failingGate(mode: "cap" | "throw") {
  let checks = 0;
  const gate: BudgetGate = {
    check: (_ws, t) => {
      checks += 1;
      if (checks < 2) return Promise.resolve({ allow: true, tier: t.tier });
      return mode === "cap" ? Promise.resolve({ allow: false }) : Promise.reject(new Error("budget store down"));
    },
  };
  return { gate, checks: () => checks };
}

type Proposal = { id: string; status: string; reject_reason: string | null; payload: Record<string, unknown>; source_type: string; source_id: string; evidence_quote: string; action_class: string };
type Item = { recordId: string; value: string; sourceId: string; quote: string; confidence: number };

describe.skipIf(!enabled)("preview and backfill a field (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const addUser = async (ws: string, role: "admin" | "member") => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Fill field')", [ws]);
    return { ws, admin: await addUser(ws, "admin"), member: await addUser(ws, "member") };
  };

  const send = (cookie: string, method: string, path: string, opts: { ai?: AiRouter; body?: unknown; pool?: pg.Pool } = {}) =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool: opts.pool ?? pool, session },
      ...(opts.ai ? { customisation: { ai: opts.ai } } : {}),
    }).request(path, {
      method,
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(opts.body ?? {}),
    });

  const addField = async (cookie: string, key: string, label: string, type = "text"): Promise<string> => {
    const res = await send(cookie, "POST", "/customisation/fields", { body: { object: "contacts", key, label, type } });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };

  // a contact with one released business mail; the mail of contact n arrives n hours into 2026
  const addContact = async (ws: string, n: number, mail: { subject?: string; snippet: string } | null, tag = "c") => {
    const email = `${tag}${n}-${ws.slice(0, 8)}@a.test`;
    const id = String((await pool.query("insert into contacts (workspace_id, first_name, email) values ($1, $2, $3) returning id", [ws, `C${n}`, email])).rows[0].id);
    const sourceId = `${tag}-${ws}-${n}`;
    if (mail) {
      await pool.query(
        `insert into capture_items (workspace_id, source_id, sender, subject, snippet, status, kind, received_at, released_at)
         values ($1, $2, $3, $4, $5, 'released', 'business', timestamptz '2026-01-01' + $6::int * interval '1 hour', now())`,
        [ws, sourceId, email.toUpperCase(), mail.subject ?? "Hello", mail.snippet, n],
      );
    }
    return { id, n, sourceId };
  };
  const industryMail = (n: number) => ({ snippet: `Our industry is Retail${n}` });

  const proposals = async (ws: string) =>
    (
      await pool.query(
        `select id, status, reject_reason, payload, source_type, source_id, evidence_quote, action_class
         from proposals where workspace_id = $1 order by created_at, id`,
        [ws],
      )
    ).rows as Proposal[];
  const count = async (table: string, ws: string) =>
    Number((await pool.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [ws])).rows[0].n);
  const writes = async (ws: string) => [await count("custom_field_values", ws), await count("field_values", ws), await count("proposals", ws)];

  const backfillProposal = (ws: string, admin: string, payload: Record<string, unknown>) =>
    withWorkspace(
      pool,
      ws,
      (c) =>
        createProposal(c, {
          actionClass: "settings",
          payload: { kind: "custom_field_backfill", object: "contacts", model: "fake-small", ...payload },
          summary: `Fill "Industry" (industry) on contacts from mail`,
          sourceType: "message",
          sourceId: "m-1",
          evidenceQuote: "industry is Retail",
        }),
      { kind: "person", id: admin },
    );

  const item = (recordId: string, value: string, extra: Partial<Item> = {}): Item => ({
    recordId,
    value,
    sourceId: `m-${recordId}`,
    quote: `industry is ${value}`,
    confidence: 0.9,
    ...extra,
  });

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    registerHandler("settings", settingsHandler);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  it("CUS-31 five of seven contacts are sampled and nothing is written", async () => {
    const { ws, admin } = await newWorkspace();
    const field = await addField(admin.cookie, "industry", "Industry");
    const sampled: { id: string }[] = [];
    for (let n = 0; n < 7; n += 1) {
      // contact 4 has a mail that names no industry
      sampled.push(await addContact(ws, n, n === 4 ? { snippet: "Thanks for the call" } : industryMail(n)));
    }
    const valued = await addContact(ws, 10, industryMail(10));
    await pool.query("insert into custom_field_values (workspace_id, definition_id, record_id, value, updated_by) values ($1, $2, $3, 'Manual', $4)", [ws, field, valued.id, admin.user]);
    await addContact(ws, 11, { subject: "", snippet: "   " });
    await addContact(ws, 12, null);
    const before = await writes(ws);

    const router = fakeRouter();
    const res = await send(admin.cookie, "POST", `/customisation/fields/${field}/preview`, { ai: router.ai });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { samples: { recordId: string; value: string | null; quote: string | null; confidence: number | null }[] };

    // the five newest mails among the seven are contacts 6, 5, 4, 3, 2
    expect(body.samples.map((s) => s.recordId)).toEqual([6, 5, 4, 3, 2].map((n) => sampled[n]?.id));
    expect(body.samples).toHaveLength(5);
    expect(body.samples[0]).toMatchObject({ value: "Retail6", quote: "industry is Retail6", confidence: 0.9 });
    expect(body.samples[2]).toEqual({ recordId: sampled[4]?.id, value: null, quote: null, confidence: null });
    expect(router.seen).toHaveLength(5);
    expect(await writes(ws)).toEqual(before);
  });

  it("CUS-33 values found become one proposal, none found stores nothing", async () => {
    const { ws, admin } = await newWorkspace();
    const field = await addField(admin.cookie, "industry", "Industry");
    const hobby = await addField(admin.cookie, "hobby", "Hobby");
    // 60 contacts; the five oldest mails name no industry, so the newest 50 all do
    for (let n = 0; n < 60; n += 1) await addContact(ws, n, n < 5 ? { snippet: "Thanks for the call" } : industryMail(n));
    const before = await writes(ws);

    const router = fakeRouter();
    const res = await send(admin.cookie, "POST", `/customisation/fields/${field}/backfill`, { ai: router.ai });
    expect(res.status).toBe(201);
    const made = (await res.json()) as { id: string; summary: string; count: number };
    expect(made.count).toBe(50);
    expect(made.summary).toContain("industry");
    expect(router.seen).toHaveLength(50);

    const rows = await proposals(ws);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.id).toBe(made.id);
    expect(row?.status).toBe("pending");
    expect(row?.action_class).toBe("settings");
    expect(row?.payload).toMatchObject({ kind: "custom_field_backfill", definitionId: field, object: "contacts", key: "industry" });
    const items = (row?.payload.items ?? []) as Item[];
    expect(items).toHaveLength(50);
    const mails = (await pool.query("select source_id, snippet from capture_items where workspace_id = $1", [ws])).rows as { source_id: string; snippet: string }[];
    const snippets = new Map(mails.map((m) => [m.source_id, m.snippet.toLowerCase()]));
    for (const i of items) expect(snippets.get(i.sourceId), i.sourceId).toContain(i.quote.toLowerCase());
    expect(row?.source_type).toBe("message");
    expect(row?.source_id).toBe(items[0]?.sourceId);
    expect(row?.evidence_quote).toBe(items[0]?.quote);
    expect(await count("custom_field_values", ws)).toBe(before[0]);
    expect(await count("field_values", ws)).toBe(before[1]);

    const none = await send(admin.cookie, "POST", `/customisation/fields/${hobby}/backfill`, { ai: fakeRouter().ai });
    expect(none.status).toBe(200);
    expect(await none.json()).toEqual({ count: 0 });
    expect(await proposals(ws)).toHaveLength(1);
  });

  it("CUS-34 each failure answers and leaves no proposal", async () => {
    const { ws, admin } = await newWorkspace();
    const field = await addField(admin.cookie, "industry", "Industry");
    for (let n = 0; n < 5; n += 1) await addContact(ws, n, industryMail(n));
    const path = `/customisation/fields/${field}/backfill`;

    // the second router call fails in three ways, after exactly two budget checks
    const gateCap = failingGate("cap");
    const cap = await send(admin.cookie, "POST", path, { ai: fakeRouter({ gate: gateCap.gate }).ai });
    expect(cap.status).toBe(503);
    expect(await cap.json()).toMatchObject({ error: "unavailable" });
    expect(gateCap.checks()).toBe(2);

    const gateDown = failingGate("throw");
    const down = await send(admin.cookie, "POST", path, { ai: fakeRouter({ gate: gateDown.gate }).ai });
    expect(down.status).toBe(503);
    expect(gateDown.checks()).toBe(2);

    const providerFails = fakeRouter({
      reply: (req, n) => {
        if (n === 2) throw new Error("provider down");
        return industryReply(req);
      },
    });
    const provider = await send(admin.cookie, "POST", path, { ai: providerFails.ai });
    expect(provider.status).toBe(503);
    expect(await provider.json()).toMatchObject({ error: "unavailable" });
    expect(providerFails.seen).toHaveLength(2);

    // admission refuses: the role seen by the admission check is a viewer, or its lookup fails
    const refusing = (mode: "role" | "unavailable"): pg.Pool =>
      new Proxy(pool, {
        get(target, prop) {
          if (prop !== "connect") {
            const v = Reflect.get(target, prop) as unknown;
            return typeof v === "function" ? v.bind(target) : v;
          }
          return async () => {
            const client = await target.connect();
            return new Proxy(client, {
              get(c, p) {
                if (p !== "query") {
                  const v = Reflect.get(c, p) as unknown;
                  return typeof v === "function" ? v.bind(c) : v;
                }
                return async (...args: unknown[]) => {
                  const sql = typeof args[0] === "string" ? args[0] : "";
                  const res = await (c.query as (...a: unknown[]) => Promise<pg.QueryResult>)(...args);
                  if (!sql.includes("autonomy_settings")) return res;
                  if (mode === "unavailable") throw new Error("admission store down");
                  return { ...res, rows: res.rows.map((r: Record<string, unknown>) => ({ ...r, role: "viewer" })) };
                };
              },
            });
          };
        },
      });
    for (const route of ["backfill", "preview"]) {
      const router = fakeRouter();
      const role = await send(admin.cookie, "POST", `/customisation/fields/${field}/${route}`, { ai: router.ai, pool: refusing("role") });
      expect(role.status, route).toBe(403);
      expect(await role.json()).toMatchObject({ error: "admission_refused" });
      const unavailable = await send(admin.cookie, "POST", `/customisation/fields/${field}/${route}`, { ai: router.ai, pool: refusing("unavailable") });
      expect(unavailable.status, route).toBe(503);
      expect(router.seen, route).toHaveLength(0);
    }
    expect(await proposals(ws)).toEqual([]);
  });

  it("CUS-35 three items are written with their evidence", async () => {
    const { ws, admin } = await newWorkspace();
    const field = await addField(admin.cookie, "industry", "Industry");
    const [c1, c2, c3] = [await addContact(ws, 1, null), await addContact(ws, 2, null), await addContact(ws, 3, null)];
    const items = [item(c1.id, "Retail1", { confidence: 0.8 }), item(c2.id, "Retail2", { confidence: 0.9 }), item(c3.id, "Retail3", { confidence: 0.95 })];
    const made = await backfillProposal(ws, admin.user, { definitionId: field, key: "industry", items });

    const guard = fakeRouter();
    const res = await send(admin.cookie, "POST", `/proposals/${made.id}/approve`, { ai: guard.ai });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "done" });
    expect(guard.seen).toHaveLength(0);

    const values = (await pool.query("select record_id, value, updated_by from custom_field_values where definition_id = $1 order by value", [field])).rows;
    expect(values).toEqual(items.map((i) => ({ record_id: i.recordId, value: i.value, updated_by: admin.user })));
    const evidence = (
      await pool.query(
        `select record_id, value, quote, model, task, source_type, source_id, confidence::float8 as confidence
         from field_values where workspace_id = $1 and field = 'custom.industry' order by value`,
        [ws],
      )
    ).rows;
    expect(evidence).toEqual(
      items.map((i) => ({ record_id: i.recordId, value: i.value, quote: i.quote, model: "fake-small", task: "field-fill", source_type: "message", source_id: i.sourceId, confidence: i.confidence })),
    );
    const winner = await withWorkspace(pool, ws, (c) => evidenceTx(c).getWinningValue(ws, { recordTable: "contacts", recordId: c1.id, field: "custom.industry" }));
    expect(winner).toMatchObject({ value: "Retail1", source: "ai", evidence: { quote: "industry is Retail1" } });
    expect((await proposals(ws))[0]?.status).toBe("done");
  });

  it("CUS-36 skipped items, a stale definition and a bad payload", async () => {
    const { ws, admin } = await newWorkspace();
    const [c1, c2, c3, c4, c5] = [await addContact(ws, 1, null), await addContact(ws, 2, null), await addContact(ws, 3, null), await addContact(ws, 4, null), await addContact(ws, 5, null)];
    const putValue = (recordId: string, value: string | null) =>
      send(admin.cookie, "PUT", `/customisation/values/contacts/${recordId}/industry`, { body: { value } });

    // an earlier field with the same key: C5's value is cleared on it, then it is deleted
    const first = await addField(admin.cookie, "industry", "Industry");
    expect((await putValue(c5.id, null)).status).toBe(200);
    expect((await send(admin.cookie, "DELETE", `/customisation/fields/${first}`, { body: { confirmKey: "industry" } })).status).toBe(204);
    const field = await addField(admin.cookie, "industry", "Industry");
    expect((await putValue(c2.id, "Manual")).status).toBe(200);
    expect((await putValue(c3.id, null)).status).toBe(200);
    await pool.query("delete from contacts where id = $1", [c1.id]);

    const items = [c1, c2, c3, c4, c5].map((c) => item(c.id, "Retail"));
    const made = await backfillProposal(ws, admin.user, { definitionId: field, key: "industry", items });
    const approved = await send(admin.cookie, "POST", `/proposals/${made.id}/approve`);
    expect(approved.status).toBe(200);
    expect(await approved.json()).toMatchObject({ status: "done" });

    const values = (await pool.query("select record_id, value from custom_field_values where definition_id = $1 order by value", [field])).rows;
    expect(values).toEqual(
      [
        { record_id: c2.id, value: "Manual" },
        { record_id: c4.id, value: "Retail" },
        { record_id: c5.id, value: "Retail" },
      ].sort((a, b) => a.value.localeCompare(b.value)),
    );
    const written = (await pool.query("select record_id from field_values where workspace_id = $1 and field = 'custom.industry' and source_type = 'message'", [ws])).rows.map((r) => r.record_id as string);
    expect(written.sort()).toEqual([c4.id, c5.id].sort());

    // a definition deleted before approval
    const gone = await addField(admin.cookie, "region", "Region");
    const stale = await backfillProposal(ws, admin.user, { definitionId: gone, key: "region", items: [item(c4.id, "North")] });
    expect((await send(admin.cookie, "DELETE", `/customisation/fields/${gone}`, { body: { confirmKey: "region" } })).status).toBe(204);
    const rejected = await send(admin.cookie, "POST", `/proposals/${stale.id}/approve`);
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({ error: "stale", reason: "field-gone" });

    // a value that fails the field's type
    const seats = await addField(admin.cookie, "seats", "Seats", "number");
    const bad = await backfillProposal(ws, admin.user, { definitionId: seats, key: "seats", items: [item(c4.id, "many")] });
    const failed = await send(admin.cookie, "POST", `/proposals/${bad.id}/approve`);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ error: "handler_failed" });

    const byId = Object.fromEntries((await proposals(ws)).map((p) => [p.id, [p.status, p.reject_reason]]));
    expect(byId[made.id]).toEqual(["done", null]);
    expect(byId[stale.id]).toEqual(["rejected", "field-gone"]);
    expect(byId[bad.id]).toEqual(["pending", null]);
    expect((await pool.query("select 1 from custom_field_values where definition_id = any($1)", [[gone, seats]])).rows).toEqual([]);
    expect((await pool.query("select 1 from field_values where workspace_id = $1 and field in ('custom.region', 'custom.seats')", [ws])).rows).toEqual([]);
  });

  it("CUS-38 another workspace's contacts and mail are never sampled", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const fieldA = await addField(a.admin.cookie, "industry", "Industry");
    const fieldB = await addField(b.admin.cookie, "industry", "Industry");
    const contactA = await addContact(a.ws, 1, industryMail(1));
    await addContact(b.ws, 2, { snippet: "BETA-SECRET industry is Retail2" });

    const router = fakeRouter();
    const preview = await send(a.admin.cookie, "POST", `/customisation/fields/${fieldA}/preview`, { ai: router.ai });
    expect(preview.status).toBe(200);
    expect(((await preview.json()) as { samples: { recordId: string }[] }).samples.map((s) => s.recordId)).toEqual([contactA.id]);
    const backfill = await send(a.admin.cookie, "POST", `/customisation/fields/${fieldA}/backfill`, { ai: router.ai });
    expect(backfill.status).toBe(201);
    expect(router.seen).toHaveLength(2);
    for (const r of router.seen) expect(r.user).not.toContain("BETA-SECRET");

    const rows = await proposals(a.ws);
    expect(rows).toHaveLength(1);
    expect(((rows[0]?.payload.items ?? []) as Item[]).map((i) => i.recordId)).toEqual([contactA.id]);
    expect(await proposals(b.ws)).toEqual([]);

    const other = await send(a.admin.cookie, "POST", `/customisation/fields/${fieldB}/preview`, { ai: router.ai });
    expect(other.status).toBe(404);
    expect(router.seen).toHaveLength(2);
  });
});
