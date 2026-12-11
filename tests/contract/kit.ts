import { randomBytes, randomUUID } from "node:crypto";
import { createAiRouter, parseDefaultCap, type AiRouter, type InWorkspace, type ModelProvider } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import { encryptSecret } from "@mycrm/shared/secrets";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, expect, vi } from "vitest";
import { createApp } from "../../apps/api/src/app";
import { mailboxDataImpact, purgeMailboxData } from "../../apps/api/src/capabilities/capture";
import { removeProposalSourceText } from "../../apps/api/src/capabilities/decisions";
import { removeQuotesForSources } from "../../apps/api/src/capabilities/evidence";
import { clearOwnerMissing } from "../../apps/api/src/capabilities/import";
import { createSession, loadSessionConfig, withWorkspace } from "../../apps/api/src/capabilities/workspaces";

export const url = process.env.DATABASE_URL;
export const enabled = Boolean(url) || Boolean(process.env.CI);

export type Role = "admin" | "member" | "viewer";
export type Row = Record<string, unknown>;
export type Call = { method: string; path: string; status: number };
export type Browser = { fetch: typeof fetch; calls: Call[]; signedIn: () => boolean };
export type Person = Browser & { user: string; ws: string };

const ORIGIN = "http://localhost:8090";
const SESSION = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: ORIGIN });
const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
const CAL = "https://www.googleapis.com/auth/calendar.readonly";
const HUBSPOT_INFO = "https://api.hubapi.com/oauth/v2/private-apps/get/access-token-info";
const GOOGLE_REVOKE = "https://oauth2.googleapis.com/revoke";
const UNROUTED = "x-contract-unrouted";

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

// Model replies by task name; an unknown task fails like a provider outage.
const MODEL_REPLIES: Record<string, string> = {
  "propose-pipeline-stages": JSON.stringify({ stages: ["Lead", "Qualified", "Proposal", "Won", "Lost"] }),
  "ask-question": JSON.stringify({ answer: "Acme Contract is a customer.", citations: ["S1"] }),
  "field-design": JSON.stringify({ object: "contacts", key: "favourite_colour", label: "Favourite colour", type: "text", choices: null }),
  "meeting.summarise": JSON.stringify({ points: [{ text: "Budget agreed", cites: [1], quote: "budget is 5000 EUR" }] }),
};

function fakeAi(): AiRouter {
  const provider: ModelProvider = {
    id: "fake",
    host: "fake.invalid",
    modelFor: (tier) => `fake-${tier}`,
    complete: async (req) => {
      const text = MODEL_REPLIES[req.task];
      if (text === undefined) throw new Error(`no fake reply for ${req.task}`);
      return { text, model: req.model, usage, costMicroUsd: 0 };
    },
  };
  return createAiRouter({
    resolveProvider: () => Promise.resolve(provider),
    budgetGate: { check: (_ws, task) => Promise.resolve({ allow: true, tier: task.tier }) },
    recorders: [],
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// The only outside services the app may reach; anything else is a test failure.
export const external: { calls: string[]; fetch: typeof fetch } = {
  calls: [],
  fetch: (async (input: Parameters<typeof fetch>[0]) => {
    const target = input instanceof Request ? input.url : String(input);
    external.calls.push(target);
    if (target === HUBSPOT_INFO) return json({ hubId: 4242, scopes: ["crm.objects.contacts.read", "crm.objects.deals.read"] });
    if (target === GOOGLE_REVOKE) return json({});
    throw new Error(`unexpected network call to ${target}`);
  }) as typeof fetch,
};

function cookieJar() {
  const jar = new Map<string, string>();
  return {
    jar,
    header: () => [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
    store: (res: Response) => {
      for (const line of res.headers.getSetCookie()) {
        const [pair = "", ...attrs] = line.split(";").map((p) => p.trim());
        const eq = pair.indexOf("=");
        const name = pair.slice(0, eq);
        const value = pair.slice(eq + 1);
        if (value === "" || attrs.some((a) => /^max-age=0$/i.test(a))) jar.delete(name);
        else jar.set(name, value);
      }
    },
  };
}

type App = ReturnType<typeof createApp>;

// Requests that reached no API route: the client and the routes disagree on a path or method.
const unrouted: string[] = [];

// A browser on the web origin: /api/* is proxied to the API with the /api prefix stripped, like vite and nginx do.
function browser(app: () => App, cookie: string | null): Browser {
  const cookies = cookieJar();
  if (cookie) cookies.store(new Response(null, { headers: { "set-cookie": cookie } }));
  const calls: Call[] = [];
  const fetchFn = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const raw = input instanceof Request ? input.url : String(input);
    const target = new URL(raw, ORIGIN);
    if (target.origin !== ORIGIN || !target.pathname.startsWith("/api/")) {
      unrouted.push(`${init?.method ?? "GET"} ${raw} is not proxied to the API`);
      return new Response(null, { status: 404 });
    }
    const headers = new Headers(init?.headers);
    const jarred = cookies.header();
    if (jarred !== "") headers.set("cookie", jarred);
    const path = `${target.pathname.slice(4)}${target.search}`;
    const res = await app().request(path, { ...init, headers });
    cookies.store(res);
    calls.push({ method: init?.method ?? "GET", path, status: res.status });
    if (res.headers.get(UNROUTED)) unrouted.push(`no API route for ${init?.method ?? "GET"} ${path}`);
    return res;
  }) as typeof fetch;
  return { fetch: fetchFn, calls, signedIn: () => cookies.jar.size > 0 };
}

export type Kit = {
  pool: () => pg.Pool;
  ai: () => AiRouter;
  encryptionKey: Buffer;
  newWorkspace: () => Promise<string>;
  as: (ws: string, role: Role) => Promise<Person>;
  anonymous: () => Browser;
  owner: (sql: string, params?: unknown[]) => Promise<Row[]>;
  inWorkspace: <T>(ws: string, fn: (c: pg.PoolClient) => Promise<T>, user?: string) => Promise<T>;
  connectMailbox: (ws: string, user: string) => Promise<string>;
};

export function useContract(): Kit {
  let pool: pg.Pool;
  let app: App;
  const ai = fakeAi();
  const encryptionKey = randomBytes(32);
  const workspaces: string[] = [];
  const users: string[] = [];

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    const inWorkspace = ((id, fn, actor) => withWorkspace(pool, id, fn, actor)) as InWorkspace;
    const aiUsage = { inWorkspace, defaultCapMicroUsd: parseDefaultCap(undefined) };
    app = createApp({
      dbReady: async () => true,
      workspaces: { pool, session: SESSION },
      plans: aiUsage,
      connections: {
        pool,
        session: SESSION,
        encryptionKey,
        google: { config: { clientId: "client.apps.googleusercontent.com", clientSecret: "shh", publicUrl: ORIGIN }, fetch: external.fetch },
        hubspot: { fetch: external.fetch, clearSyncPause: clearOwnerMissing },
        purgeMailboxData: (client, workspaceId, accountEmail) =>
          purgeMailboxData(client, workspaceId, accountEmail, { evidence: removeQuotesForSources, decisions: removeProposalSourceText }),
        mailboxDataImpact,
      },
      agentTokens: { pool, session: SESSION },
      onboarding: { pool, ai },
      briefs: { pool, ai },
      ask: { pool, ai },
      memory: { pool, ai },
      customisation: { ai },
      meetings: { ai },
    });
    app.notFound((c) => c.json({ error: "not_found" }, 404, { [UNROUTED]: "1" }));
    vi.stubGlobal("fetch", () => Promise.reject(new Error("contract tests never use the global fetch")));
  });

  afterEach(() => {
    expect(unrouted.splice(0)).toEqual([]);
    expect(external.calls.filter((c) => c !== HUBSPOT_INFO && c !== GOOGLE_REVOKE)).toEqual([]);
    external.calls.length = 0;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  const owner = async (sql: string, params: unknown[] = []): Promise<Row[]> => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r.rows as Row[];
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  return {
    pool: () => pool,
    ai: () => ai,
    encryptionKey,
    newWorkspace: async () => {
      const ws = randomUUID();
      workspaces.push(ws);
      await pool.query("insert into workspaces (id, name) values ($1, 'Contract')", [ws]);
      return ws;
    },
    as: async (ws, role) => {
      const user = randomUUID();
      users.push(user);
      await pool.query("insert into users (id, email, display_name) values ($1, $2, 'Contract Person')", [user, `${user}@t.test`]);
      await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
      const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, SESSION));
      return { ...browser(() => app, made.cookie), user, ws };
    },
    anonymous: () => browser(() => app, null),
    owner,
    inWorkspace: (ws, fn, user) => withWorkspace(pool, ws, fn, user ? { kind: "person", id: user } : { kind: "system", id: null }),
    connectMailbox: async (ws, user) => {
      const email = `${user}@t.test`;
      await owner(
        `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
         values ($1, $2, 'google', $3, array[$4, $5], $6)`,
        [ws, user, email, GMAIL, CAL, encryptSecret(encryptionKey, "rt-contract", `mailbox-refresh-token:${ws}:${user}`)],
      );
      return email;
    },
  };
}
