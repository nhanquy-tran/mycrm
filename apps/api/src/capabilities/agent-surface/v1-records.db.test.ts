import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createProposal } from "../decisions";
import { loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Scope = "read" | "draft" | "write" | "send";
type Contact = { id: string; firstName: string; email: string | null; companyId: string | null };
type Page = { contacts: Contact[]; next: string | null };

describe.skipIf(!enabled)("REST API v1 records (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const owner = async (sql: string, params: unknown[]) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r;
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'API v1')", [ws]);
    return ws;
  };

  // memberships are 10 days old so a token created now is not older than its owner's membership
  const addUser = async (ws: string, role: "admin" | "member" | "viewer") => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await owner(
      "insert into workspace_members (workspace_id, user_id, role, created_at) values ($1, $2, $3, now() - interval '10 days')",
      [ws, user, role],
    );
    return user;
  };

  const issue = async (ws: string, user: string, scopes: Scope[]) => {
    const secret = `mcrm_at_${randomBytes(32).toString("base64url")}`;
    const hash = createHmac("sha256", session.secret).update(`agent-token:${secret}`).digest("hex");
    const r = await owner(
      `insert into agent_tokens (workspace_id, user_id, name, scopes, token_hash, prefix, created_at, expires_at)
       values ($1, $2, 'agent', $3, $4, $5, now() - interval '1 hour', now() + interval '1 day') returning id`,
      [ws, user, scopes, hash, secret.slice(0, 12)],
    );
    return { secret, id: r.rows[0].id as string, headers: { authorization: `Bearer ${secret}` } };
  };

  const addContact = async (ws: string, firstName: string, minutesAgo: number) => {
    const r = await owner(
      "insert into contacts (workspace_id, first_name, created_at) values ($1, $2, now() - $3::interval) returning id",
      [ws, firstName, `${minutesAgo} minutes`],
    );
    return r.rows[0].id as string;
  };

  const contactNames = async (ws: string) =>
    (await withWorkspace(pool, ws, (c) => c.query<{ first_name: string }>("select first_name from contacts order by first_name"))).rows.map(
      (r) => r.first_name,
    );

  const appFor = (db: pg.Pool = pool) =>
    createApp({ dbReady: async () => true, workspaces: { pool: db, session }, apiV1: { pool: db, session } });

  const send = (method: string, path: string, headers: Record<string, string>, body?: unknown, db: pg.Pool = pool) =>
    appFor(db).request(path, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });

  // a pool whose contact inserts fail, to show a store failure answers 503 and writes nothing
  const failingInserts = (): pg.Pool =>
    ({
      connect: async () => {
        const real = await pool.connect();
        return {
          query: (text: unknown, ...rest: unknown[]) =>
            typeof text === "string" && /insert\s+into\s+(public\.)?contacts/i.test(text)
              ? Promise.reject(new Error("store is down"))
              : (real.query as (...a: unknown[]) => Promise<unknown>)(text, ...rest),
          release: (err?: Error | boolean) => real.release(err),
        };
      },
      query: (...a: unknown[]) => (pool.query as (...x: unknown[]) => Promise<unknown>)(...a),
      on: () => undefined,
    }) as unknown as pg.Pool;

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  it("AGT-23 pages continue and bad input is rejected", async () => {
    const ws = await newWorkspace();
    const other = await newWorkspace();
    const member = await addUser(ws, "member");
    const token = await issue(ws, member, ["read"]);
    // newest first: c1 is 1 minute old, c5 is 5 minutes old
    const ids: string[] = [];
    for (let i = 1; i <= 5; i += 1) ids.push(await addContact(ws, `c${i}`, i));
    await addContact(other, "foreign", 0);

    const sizes: number[] = [];
    const seen: string[] = [];
    let cursor: string | null = null;
    let last: Page | null = null;
    for (let guard = 0; guard < 3; guard += 1) {
      const qs: string = `limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const res = await send("GET", `/api/v1/contacts?${qs}`, token.headers);
      expect(res.status).toBe(200);
      const page = (await res.json()) as Page;
      sizes.push(page.contacts.length);
      seen.push(...page.contacts.map((c) => c.id));
      cursor = page.next;
      last = page;
    }
    expect(sizes).toEqual([2, 2, 1]);
    expect(seen).toEqual(ids);
    expect(last?.next).toBeNull();

    for (const qs of ["cursor=zzz", "limit=0", "limit=101", "limit=abc", "companyId=abc"]) {
      const res = await send("GET", `/api/v1/contacts?${qs}`, token.headers);
      expect(res.status, qs).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }

    const defaults = (await (await send("GET", "/api/v1/contacts", token.headers)).json()) as Page;
    expect(defaults.contacts).toHaveLength(5);
    expect(defaults.contacts.some((c) => c.firstName === "foreign")).toBe(false);
  });

  it("AGT-24 foreign and malformed ids are 404", async () => {
    const wsA = await newWorkspace();
    const wsB = await newWorkspace();
    const member = await addUser(wsA, "member");
    const token = await issue(wsA, member, ["read"]);
    const mine = await addContact(wsA, "mine", 1);
    const theirs = await addContact(wsB, "theirs", 1);

    const got = await send("GET", `/api/v1/contacts/${mine}`, token.headers);
    expect(got.status).toBe(200);
    expect(await got.json()).toMatchObject({ id: mine, firstName: "mine" });
    for (const id of [theirs, randomUUID(), "abc"]) {
      const res = await send("GET", `/api/v1/contacts/${id}`, token.headers);
      expect(res.status, id).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
  });

  it("AGT-25 create records edits and the token in the audit", async () => {
    const ws = await newWorkspace();
    const member = await addUser(ws, "member");
    const token = await issue(ws, member, ["read", "write"]);
    await owner(
      "insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'record_create', 'do_and_tell')",
      [ws],
    );

    const created = await send("POST", "/api/v1/contacts", token.headers, { firstName: "Ada", email: "ada@example.com" });
    expect(created.status).toBe(201);
    const view = (await created.json()) as Contact;
    expect(view).toMatchObject({ firstName: "Ada", email: "ada@example.com" });

    const edits = await withWorkspace(pool, ws, (c) =>
      c.query("select 1 from person_edits where record_table = 'contacts' and record_id = $1", [view.id]),
    );
    expect(edits.rows).toHaveLength(0);
    const audit = await withWorkspace(pool, ws, (c) =>
      c.query<{ actor_kind: string; actor_id: string }>(
        "select actor_kind, actor_id from audit_events where table_name = 'contacts' and row_id = $1 and operation = 'insert'",
        [view.id],
      ),
    );
    expect(audit.rows).toEqual([{ actor_kind: "agent", actor_id: token.id }]);

    for (const body of [{}, "this is not json", { firstName: "Bob", companyId: randomUUID() }]) {
      const res = await send("POST", "/api/v1/contacts", token.headers, body);
      expect(res.status).toBe(400);
    }
    const unknownCompany = await send("POST", "/api/v1/contacts", token.headers, { firstName: "Bob", companyId: randomUUID() });
    expect(await unknownCompany.json()).toEqual({ error: "company_not_found" });
    const noName = await send("POST", "/api/v1/contacts", token.headers, {});
    expect(await noName.json()).toEqual({ error: "invalid_request" });

    const down = await send("POST", "/api/v1/contacts", token.headers, { firstName: "Cy" }, failingInserts());
    expect(down.status).toBe(503);
    expect(await contactNames(ws)).toEqual(["Ada"]);
  });

  it("AGT-26 the list hides the payload and has no decide route", async () => {
    const ws = await newWorkspace();
    const member = await addUser(ws, "member");
    const viewer = await addUser(ws, "viewer");
    const reader = await issue(ws, member, ["read"]);
    const writer = await issue(ws, member, ["write"]);
    const viewerToken = await issue(ws, viewer, ["read"]);
    const marker = `secret-marker-${randomUUID()}`;
    const proposal = await withWorkspace(
      pool,
      ws,
      (c) =>
        createProposal(c, {
          actionClass: "internal_write",
          payload: { marker },
          summary: "Move Acme to won",
          sourceType: "message",
          sourceId: `msg-${randomUUID()}`,
          evidenceQuote: "they said yes",
        }),
      { kind: "person", id: member },
    );

    const listed = await send("GET", "/api/v1/proposals?status=pending", reader.headers);
    expect(listed.status).toBe(200);
    const text = await listed.text();
    expect(text).not.toContain(marker);
    expect(text).not.toContain("payload");
    expect(text).toContain(proposal.id);

    expect((await send("GET", "/api/v1/proposals?status=bogus", reader.headers)).status).toBe(400);

    const approve = await send("POST", `/api/v1/proposals/${proposal.id}/approve`, reader.headers);
    expect(approve.status).toBe(404);
    const status = await withWorkspace(pool, ws, (c) => c.query<{ status: string }>("select status from proposals where id = $1", [proposal.id]));
    expect(status.rows[0]?.status).toBe("pending");

    const noScope = await send("GET", "/api/v1/proposals", writer.headers);
    expect(noScope.status).toBe(403);
    expect(await noScope.json()).toEqual({ error: "insufficient_scope" });

    const viewerProposals = await send("GET", "/api/v1/proposals", viewerToken.headers);
    expect(viewerProposals.status).toBe(403);
    expect(await viewerProposals.json()).toEqual({ error: "forbidden" });
    expect((await send("GET", "/api/v1/contacts", viewerToken.headers)).status).toBe(200);
  });

  it("AGT-28 a header or body naming another workspace is ignored", async () => {
    const wsA = await newWorkspace();
    const wsB = await newWorkspace();
    const memberA = await addUser(wsA, "member");
    const memberB = await addUser(wsB, "member");
    const tokenA = await issue(wsA, memberA, ["read", "write"]);
    await issue(wsB, memberB, ["read", "write"]);
    await owner(
      "insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'record_create', 'do_and_tell')",
      [wsA],
    );
    await addContact(wsA, "a-one", 2);
    await addContact(wsB, "b-one", 2);
    const headers = { ...tokenA.headers, "x-workspace-id": wsB };

    const list = (await (await send("GET", "/api/v1/contacts", headers)).json()) as Page;
    expect(list.contacts.map((c) => c.firstName)).toEqual(["a-one"]);

    const created = await send("POST", "/api/v1/contacts", headers, { firstName: "Ada", workspaceId: wsB });
    expect(created.status).toBe(201);
    expect(await contactNames(wsA)).toEqual(["Ada", "a-one"]);
    expect(await contactNames(wsB)).toEqual(["b-one"]);
  });
});
