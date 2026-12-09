import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { createProposal, proposeSendMail, registerHandler, sendMailHandler, type SendMailDeps, type SendMailInput } from "./index";
import { makeEnv } from "./proposals-kit.test";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const SEND = "https://www.googleapis.com/auth/gmail.send";
const READ = "https://www.googleapis.com/auth/gmail.readonly";

// Real lookups against the test database, as the api entry point wires them.
const deps: SendMailDeps = {
  hasScope: async (c, userId, scope) =>
    (
      await c.query<{ ok: boolean }>(
        "select public.mailbox_has_scope(nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2) as ok",
        [userId, scope],
      )
    ).rows[0]?.ok === true,
  contactEmails: async (c, emails) =>
    (await c.query<{ e: string }>("select distinct lower(btrim(email)) as e from contacts where lower(btrim(email)) = any($1)", [emails]))
      .rows.map((r) => r.e),
  recordRefusedSend: async () => undefined,
};

type Outbox = { id: string; status: string; subject: string | null; body: string | null; from_user_id: string | null; proposal_id: string };

describe.skipIf(!enabled)("send mail approval (database)", () => {
  let pool: pg.Pool;
  const env = makeEnv(() => pool);
  const { person, newWorkspace, send, row } = env;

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

  const asOwner = async (fn: (c: pg.PoolClient) => Promise<unknown>) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await fn(c);
      await c.query("commit");
    } catch (err) {
      await c.query("rollback");
      throw err;
    } finally {
      c.release();
    }
  };

  const connect = (ws: string, user: string, scopes: string[]) =>
    asOwner((c) =>
      c.query(
        `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
         values ($1, $2, 'google', $3, $4, 'v1.a.b.c')`,
        [ws, user, `${randomUUID()}@t.test`, scopes],
      ),
    );

  const addContact = (ws: string, email: string | null) =>
    pool.query("insert into contacts (workspace_id, first_name, email) values ($1, 'C', $2)", [ws, email]);

  const input = (from: string, over: Partial<SendMailInput> = {}): SendMailInput => ({
    fromUserId: from,
    to: ["ann@x.com"],
    subject: "Hello Ann",
    body: "Short body",
    evidence: { sourceType: "message", sourceId: `msg-${randomUUID()}`, evidenceQuote: "Please write to Ann" },
    ...over,
  });

  const propose = (ws: string, i: SendMailInput, actor: { kind: "person" | "agent"; id: string }) =>
    withWorkspace(pool, ws, (c) => proposeSendMail(c, i, deps), actor);

  const agent = () => ({ kind: "agent" as const, id: randomUUID() });

  const rows = async (ws: string) =>
    (
      await withWorkspace(pool, ws, (c) =>
        c.query<Outbox>("select id, status, subject, body, from_user_id, proposal_id from outbound_mail order by created_at"),
      )
    ).rows;

  const proposals = async (ws: string) =>
    (
      await withWorkspace(pool, ws, (c) =>
        c.query<{ id: string; status: string; summary: string; payload: Record<string, unknown>; evidence_quote: string }>(
          "select id, status, summary, payload, evidence_quote from proposals where action_class = 'external_send'",
        ),
      )
    ).rows;

  it("DEC-60 a proposal is stored and nothing is sent", async () => {
    const { ws, member } = await newWorkspace();
    await connect(ws, member.user, [SEND]);
    await addContact(ws, "ann@x.com");
    // 600 characters: the summary keeps the first 500, then an ellipsis
    const body = "a".repeat(500) + "b".repeat(100);
    const quote = `quote ${randomUUID()}`;

    const made = await propose(
      ws,
      input(member.user, { body, evidence: { sourceType: "message", sourceId: "msg-1", evidenceQuote: quote } }),
      person(member.user),
    );
    expect(made.ok).toBe(true);

    const stored = await proposals(ws);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.status).toBe("pending");
    expect(stored[0]?.evidence_quote).toBe(quote);
    expect(stored[0]?.payload).toEqual({ kind: "send-mail", outboxId: expect.any(String) });
    expect(JSON.stringify(stored[0]?.payload)).not.toContain("Hello Ann");
    expect(stored[0]?.summary).toBe(`Send email to ann@x.com\nSubject: Hello Ann\n${"a".repeat(500)}…`);
    const out = await rows(ws);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ status: "awaiting", subject: "Hello Ann", body, from_user_id: member.user });
    expect(out[0]?.id).toBe((stored[0]?.payload as { outboxId: string }).outboxId);

    // a body of exactly 500 characters has no ellipsis
    const exact = await propose(ws, input(member.user, { body: "c".repeat(500) }), person(member.user));
    expect(exact.ok).toBe(true);
    expect((await proposals(ws)).some((p) => p.summary.endsWith(`${"c".repeat(500)}`))).toBe(true);

    // level off: refused, nothing more stored
    await asOwner((c) => c.query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'external_send', 'off')", [ws]));
    const before = (await proposals(ws)).length;
    const refused = await propose(ws, input(member.user), person(member.user));
    expect(refused).toEqual({ ok: false, error: "refused" });
    expect((await proposals(ws)).length).toBe(before);
    expect(await rows(ws)).toHaveLength(2);
  });

  it("DEC-61 a non-contact or malformed request is refused", async () => {
    const { ws, member, member2 } = await newWorkspace();
    await connect(ws, member.user, [SEND]);
    await addContact(ws, "ann@x.com");
    await addContact(ws, null);
    const p = person(member.user);

    expect(await propose(ws, input(member.user, { to: ["  ANN@x.com "] }), p)).toMatchObject({ ok: true });
    const count = async () => (await proposals(ws)).length + (await rows(ws)).length;
    const base = await count();

    expect(await propose(ws, input(member.user, { to: ["ann@x.com", "bob@x.com"] }), p)).toEqual({
      ok: false,
      error: "recipient_not_contact",
    });
    expect(await propose(ws, input(member.user, { subject: "Hi\r\nBcc: evil@x.com" }), p)).toEqual({ ok: false, error: "invalid_request" });
    expect(await propose(ws, input(member2.user), p)).toEqual({ ok: false, error: "invalid_request" });
    expect(await propose(ws, input(member.user, { to: [] }), p)).toEqual({ ok: false, error: "invalid_request" });
    expect(await propose(ws, input(member.user, { to: ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com", "f@x.com"] }), p)).toEqual({
      ok: false,
      error: "invalid_request",
    });
    expect(await propose(ws, input(member.user, { subject: "   " }), p)).toEqual({ ok: false, error: "invalid_request" });
    expect(await propose(ws, input(member.user, { body: "" }), p)).toEqual({ ok: false, error: "invalid_request" });
    expect(await propose(ws, input(member.user, { to: ["ann@x.com\n"] }), p)).toEqual({ ok: false, error: "invalid_request" });
    expect(await count()).toBe(base);
  });

  it("DEC-62 a missing scope fails at proposal and at approval", async () => {
    const { ws, member, member2, admin, viewer } = await newWorkspace();
    await addContact(ws, "ann@x.com");
    await connect(ws, member.user, [READ]);
    await connect(ws, member2.user, [SEND]);
    await connect(ws, admin.user, [SEND]);

    expect(await propose(ws, input(member.user), person(member.user))).toEqual({ ok: false, error: "scope_missing" });
    // no connection at all
    expect(await propose(ws, input(viewer.user), agent())).toEqual({ ok: false, error: "scope_missing" });
    expect(await proposals(ws)).toHaveLength(0);

    const lost = await propose(ws, input(member2.user), person(member2.user));
    const kept = await propose(ws, input(admin.user), person(admin.user));
    if (!lost.ok || !kept.ok) throw new Error("proposals were not stored");
    await asOwner((c) => c.query("update mailbox_connections set scopes = $2 where workspace_id = $1 and user_id = $3", [ws, [READ], member2.user]));

    const staleRes = await send("POST", `/proposals/${lost.proposalId}/approve`, member2.cookie);
    expect(staleRes.status).toBe(409);
    expect(await staleRes.json()).toMatchObject({ error: "stale", reason: "scope-missing" });
    const stale = await row(ws, lost.proposalId);
    expect(stale?.status).toBe("rejected");
    expect(stale?.reject_reason).toBe("scope-missing");

    const ok = await send("POST", `/proposals/${kept.proposalId}/approve`, admin.cookie);
    expect(ok.status).toBe(200);
    const byProposal = new Map((await rows(ws)).map((r) => [r.proposal_id, r.status]));
    expect(byProposal.get(lost.proposalId)).toBe("awaiting");
    expect(byProposal.get(kept.proposalId)).toBe("queued");
  });

  it("DEC-63 approving queues one row and sends nothing", async () => {
    const { ws, member } = await newWorkspace();
    await connect(ws, member.user, [SEND]);
    await addContact(ws, "ann@x.com");
    const made = await propose(ws, input(member.user), agent());
    if (!made.ok) throw new Error("proposal was not stored");

    const first = await send("POST", `/proposals/${made.proposalId}/approve`, member.cookie);
    expect(first.status).toBe(200);
    const second = await send("POST", `/proposals/${made.proposalId}/approve`, member.cookie);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: "not_pending" });
    const queued = await rows(ws);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.status).toBe("queued");
    const sentAt = await withWorkspace(pool, ws, (c) => c.query("select 1 from outbound_mail where sent_at is not null or attempts > 0"));
    expect(sentAt.rowCount).toBe(0);

    // a rollback after the handler returns the row to awaiting
    const again = await propose(ws, input(member.user, { subject: "Second" }), agent());
    if (!again.ok) throw new Error("proposal was not stored");
    const handler = sendMailHandler(deps);
    await expect(
      withWorkspace(pool, ws, async (c) => {
        await c.query("update proposals set status = 'approved', decided_by = $2, decided_at = now() where id = $1", [again.proposalId, member.user]);
        await handler(c, {
          id: again.proposalId,
          workspaceId: ws,
          actionClass: "external_send",
          payload: (await proposals(ws)).find((p) => p.id === again.proposalId)?.payload ?? {},
          status: "approved",
        });
        throw new Error("abort after handler");
      }, person(member.user)),
    ).rejects.toThrow("abort after handler");
    expect((await rows(ws)).find((r) => r.proposal_id === again.proposalId)?.status).toBe("awaiting");
  });

  it("DEC-66 another member cannot approve a send from my mailbox", async () => {
    const { ws, member, member2 } = await newWorkspace();
    await connect(ws, member.user, [SEND]);
    await addContact(ws, "ann@x.com");
    const made = await propose(ws, input(member.user), agent());
    if (!made.ok) throw new Error("proposal was not stored");

    const res = await send("POST", `/proposals/${made.proposalId}/approve`, member2.cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "stale", reason: "sender-not-approver" });
    expect((await row(ws, made.proposalId))?.status).toBe("rejected");
    expect((await rows(ws))[0]?.status).not.toBe("queued");
  });

  it("DEC-66 a deleted contact makes the approval stale", async () => {
    const { ws, member } = await newWorkspace();
    await connect(ws, member.user, [SEND]);
    await addContact(ws, "ann@x.com");
    const made = await propose(ws, input(member.user), person(member.user));
    if (!made.ok) throw new Error("proposal was not stored");
    await pool.query("delete from contacts where workspace_id = $1 and email = 'ann@x.com'", [ws]);

    const res = await send("POST", `/proposals/${made.proposalId}/approve`, member.cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "stale", reason: "recipient-unknown" });
    expect((await row(ws, made.proposalId))?.status).toBe("rejected");
    expect((await rows(ws))[0]?.status).not.toBe("queued");
  });

  it("DEC-67 isolation and guards hold", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await connect(a.ws, a.member.user, [SEND]);
    await connect(b.ws, b.member.user, [SEND]);

    const makeRow = async (ws: string, user: string, to = "ann@t.test") => {
      const stored = await withWorkspace(
        pool,
        ws,
        async (c) => {
          const p = await createProposal(c, {
            actionClass: "external_send",
            payload: { kind: "send-mail" },
            summary: "Send email",
            sourceType: "message",
            sourceId: `msg-${randomUUID()}`,
            evidenceQuote: "quote",
          });
          const o = await c.query<{ id: string }>(
            `insert into outbound_mail (workspace_id, proposal_id, from_user_id, to_emails, subject, body)
             values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2, $3, 'S', 'B') returning id`,
            [p.id, user, [to]],
          );
          await c.query("update outbound_mail set status = 'queued', queued_at = now() where id = $1", [o.rows[0]?.id]);
          return { proposalId: p.id, id: o.rows[0]?.id ?? "" };
        },
        person(user),
      );
      return stored;
    };
    const rowA = await makeRow(a.ws, a.member.user);
    const rowB = await makeRow(b.ws, b.member.user);

    expect((await rows(a.ws)).map((r) => r.id)).toEqual([rowA.id]);
    expect((await rows(b.ws)).map((r) => r.id)).toEqual([rowB.id]);
    const none = await withAppRole(pool, (c) => c.query("select id from outbound_mail"));
    expect(none.rowCount).toBe(0);

    const scope = (ws: string, asWs: string, user: string) =>
      withWorkspace(pool, asWs, async (c) => (await c.query<{ ok: boolean }>("select public.mailbox_has_scope($1, $2, $3) as ok", [ws, user, SEND])).rows[0]?.ok);
    expect(await scope(a.ws, a.ws, a.member.user)).toBe(true);
    expect(await scope(b.ws, a.ws, b.member.user)).toBe(false);
    expect(await scope(a.ws, a.ws, b.member.user)).toBe(false);

    const attempt = (sql: string, params: unknown[]) => withWorkspace(pool, a.ws, (c) => c.query(sql, params), person(a.member.user));
    await expect(attempt("update outbound_mail set to_emails = array['evil@x.com'] where id = $1", [rowA.id])).rejects.toMatchObject({ code: "42501" });
    await expect(attempt("update outbound_mail set from_user_id = $2 where id = $1", [rowA.id, a.member2.user])).rejects.toMatchObject({ code: "42501" });
    await expect(attempt("update outbound_mail set proposal_id = $2 where id = $1", [rowA.id, rowB.proposalId])).rejects.toMatchObject({ code: "42501" });
    await expect(attempt("delete from outbound_mail where id = $1", [rowA.id])).rejects.toMatchObject({ code: "42501" });
    // blanking the text of a queued row is not a purge
    await expect(attempt("update outbound_mail set body = null, subject = null where id = $1", [rowA.id])).rejects.toThrow();
    await expect(
      attempt(
        `insert into outbound_mail (workspace_id, proposal_id, to_emails, subject, body)
         values ($1, $2, array['ann@t.test'], 'S', 'B')`,
        [a.ws, rowA.proposalId],
      ),
    ).rejects.toMatchObject({ code: "23505" });
    // status moves forward only
    await attempt("update outbound_mail set status = 'sending' where id = $1", [rowA.id]);
    await attempt("update outbound_mail set status = 'sent', finished_at = now() where id = $1", [rowA.id]);
    await expect(attempt("update outbound_mail set status = 'queued', finished_at = null where id = $1", [rowA.id])).rejects.toThrow();
    // a sent row may be blanked
    await attempt("update outbound_mail set subject = null, body = null where id = $1", [rowA.id]);
    expect((await rows(a.ws))[0]).toMatchObject({ status: "sent", subject: null, body: null });

    // deleting the sender nulls from_user_id and leaves the status alone
    await pool.query("delete from users where id = $1", [b.member.user]);
    const afterDelete = (await rows(b.ws))[0];
    expect(afterDelete?.from_user_id).toBeNull();
    expect(afterDelete?.status).toBe("queued");
  });
});
