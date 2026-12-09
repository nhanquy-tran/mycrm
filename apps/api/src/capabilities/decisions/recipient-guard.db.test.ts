import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordRefusedSend } from "../audit";
import { withAppRole, withWorkspace } from "../workspaces";
import { guardRecipients, proposeSendMail, registerHandler, sendMailHandler, type SendMailDeps, type SendMailInput } from "./index";
import { makeEnv } from "./proposals-kit.test";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const SEND = "https://www.googleapis.com/auth/gmail.send";

type Audit = { actor_kind: string; actor_id: string | null; operation: string; table_name: string; row_id: string; changed_columns: string[] };

describe.skipIf(!enabled)("recipient guard (database)", () => {
  let pool: pg.Pool;
  const env = makeEnv(() => pool);
  const { person, newWorkspace, send, row } = env;

  // the contact lookup is the real one; calls are recorded and a switch makes it fail
  const lookups: string[][] = [];
  let lookupFails = false;
  const deps: SendMailDeps = {
    hasScope: async (c, userId, scope) =>
      (
        await c.query<{ ok: boolean }>(
          "select public.mailbox_has_scope(nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2) as ok",
          [userId, scope],
        )
      ).rows[0]?.ok === true,
    contactEmails: async (c, emails) => {
      lookups.push(emails);
      if (lookupFails) throw new Error("lookup down");
      return (
        await c.query<{ e: string }>("select distinct lower(btrim(email)) as e from contacts where lower(btrim(email)) = any($1::text[])", [
          emails.map((e) => e.trim().toLowerCase()),
        ])
      ).rows.map((r) => r.e);
    },
    recordRefusedSend: (ws, actor, reason) => recordRefusedSend(pool, ws, actor, reason),
  };

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    registerHandler("external_send", sendMailHandler(deps));
  });

  afterAll(async () => {
    if (!pool) return;
    await env.cleanup();
    await pool.end();
  });

  const connect = async (ws: string, user: string) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(
        `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
         values ($1, $2, 'google', $3, $4, 'v1.a.b.c')`,
        [ws, user, `${randomUUID()}@t.test`, [SEND]],
      );
      await c.query("commit");
    } catch (err) {
      await c.query("rollback");
      throw err;
    } finally {
      c.release();
    }
  };

  const addContact = (ws: string, email: string) =>
    pool.query("insert into contacts (workspace_id, first_name, email) values ($1, 'C', $2)", [ws, email]);

  const input = (from: string, to: string[]): SendMailInput => ({
    fromUserId: from,
    to,
    subject: "Hello",
    body: "Short body",
    evidence: { sourceType: "message", sourceId: `msg-${randomUUID()}`, evidenceQuote: "Please write" },
  });

  const guardAudit = async (ws: string) =>
    (
      await withWorkspace(pool, ws, (c) =>
        c.query<Audit>(
          "select actor_kind, actor_id, operation, table_name, row_id, changed_columns from audit_events where table_name = 'send_guard' order by id",
        ),
      )
    ).rows;

  const outbox = async (ws: string) =>
    (await withWorkspace(pool, ws, (c) => c.query<{ status: string; to_emails: string[] }>("select status, to_emails from outbound_mail"))).rows;

  it("SAF-15 a refused send leaves one audit row even when the caller rolls back", async () => {
    const { ws, member } = await newWorkspace();
    await connect(ws, member.user);
    await addContact(ws, "ann@x.com");
    const before = (await guardAudit(ws)).length;
    const agentActor = { kind: "agent" as const, id: randomUUID() };

    for (const actor of [person(member.user), agentActor]) {
      await expect(
        withWorkspace(
          pool,
          ws,
          async (c) => {
            expect(await proposeSendMail(c, input(member.user, ["eve@y.com"]), deps)).toEqual({ ok: false, error: "recipient_not_contact" });
            throw new Error("caller rolls back");
          },
          actor,
        ),
      ).rejects.toThrow("caller rolls back");
    }

    const rows = (await guardAudit(ws)).slice(before);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r).toMatchObject({ operation: "insert", table_name: "send_guard", changed_columns: ["recipient_not_contact"] });
      expect(JSON.stringify(r)).not.toContain("eve@y.com");
    }
    expect(rows.map((r) => [r.actor_kind, r.actor_id]).sort()).toEqual(
      [
        ["agent", agentActor.id],
        ["person", member.user],
      ].sort(),
    );
    // nothing was stored by the rolled-back proposals
    expect(await outbox(ws)).toHaveLength(0);
  });

  it("SAF-17 both entry points call the guard on one stored form", async () => {
    const { ws, member } = await newWorkspace();
    await connect(ws, member.user);
    await addContact(ws, "ann@x.com");

    lookups.length = 0;
    const made = await withWorkspace(pool, ws, (c) => proposeSendMail(c, input(member.user, ["Ann Lee <ANN@x.com>"]), deps), person(member.user));
    if (!made.ok) throw new Error("proposal was not stored");
    // the guard ran at proposal: the lookup saw the normalised address
    expect(lookups.flat()).toContain("ann@x.com");
    expect((await outbox(ws))[0]?.to_emails).toEqual(["ann@x.com"]);

    await pool.query("delete from contacts where workspace_id = $1 and email = 'ann@x.com'", [ws]);
    lookups.length = 0;
    const res = await send("POST", `/proposals/${made.proposalId}/approve`, member.cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "stale", reason: "recipient-unknown" });
    // the guard ran at approval with the stored form
    expect(lookups.flat()).toContain("ann@x.com");
    expect((await row(ws, made.proposalId))?.status).toBe("rejected");
    expect((await outbox(ws))[0]?.status).toBe("awaiting");
  });

  it("SAF-18 another workspace's contact does not count", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await addContact(b.ws, "ann@x.com");
    const actor = person(a.member.user);
    const request = { to: ["ann@x.com"], cc: [], bcc: [], actor };

    const asA = await withWorkspace(pool, a.ws, (c) => guardRecipients(c, request, deps), actor);
    expect(asA).toEqual({ ok: false, error: "recipient_not_contact" });
    const asB = await withWorkspace(pool, b.ws, (c) => guardRecipients(c, request, deps), actor);
    expect(asB).toMatchObject({ ok: true });

    // app role with no workspace set: unavailable, and no lookup was made
    lookups.length = 0;
    const none = await withAppRole(pool, (c) => guardRecipients(c, request, deps));
    expect(none).toEqual({ ok: false, error: "unavailable" });
    expect(lookups).toHaveLength(0);
  });

  it("SAF-19 a lookup outage at approval does not reject the proposal", async () => {
    const { ws, member } = await newWorkspace();
    await connect(ws, member.user);
    await addContact(ws, "ann@x.com");
    const made = await withWorkspace(pool, ws, (c) => proposeSendMail(c, input(member.user, ["ann@x.com"]), deps), person(member.user));
    if (!made.ok) throw new Error("proposal was not stored");

    lookupFails = true;
    try {
      const res = await send("POST", `/proposals/${made.proposalId}/approve`, member.cookie);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: "handler_failed" });
    } finally {
      lookupFails = false;
    }
    expect((await row(ws, made.proposalId))?.status).toBe("pending");
    expect((await outbox(ws))[0]?.status).toBe("awaiting");
  });
});
