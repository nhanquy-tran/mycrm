import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { deliverQueued, maintainOutbox, type DeliveryDeps, type GmailSender } from "./index";
import { makeEnv } from "./proposals-kit.test";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const SEND = "https://www.googleapis.com/auth/gmail.send";
const REDACTED = "Send email (text removed after 30 days)";
const SYSTEM = { kind: "system" as const, id: null };
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

type MailRow = {
  id: string;
  status: string;
  error_code: string | null;
  attempts: number;
  subject: string | null;
  body: string | null;
  sent_at: Date | null;
  finished_at: Date | null;
};
type ProposalRow = { id: string; status: string; summary: string; reject_reason: string | null; decided_by: string | null; decided_at: Date | null };

describe.skipIf(!enabled)("outbound mail delivery (database)", () => {
  let pool: pg.Pool;
  const env = makeEnv(() => pool);
  const { newWorkspace } = env;

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await env.cleanup();
    await pool.end();
  });

  const deps = (sender: GmailSender): DeliveryDeps => ({
    sender,
    hasScope: async (c, userId, scope) =>
      (
        await c.query<{ ok: boolean }>("select public.mailbox_has_scope(nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2) as ok", [
          userId,
          scope,
        ])
      ).rows[0]?.ok === true,
    contactLookup: {
      contactEmails: async (c, emails) =>
        (await c.query<{ e: string }>("select distinct lower(btrim(email)) as e from contacts where lower(btrim(email)) = any($1)", [emails])).rows.map(
          (r) => r.e,
        ),
      recordRefusedSend: async () => undefined,
    },
  });

  // a workspace whose member may send from Gmail to the contact ann@x.com
  const mailbox = async () => {
    const made = await newWorkspace();
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(
        `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
         values ($1, $2, 'google', $3, $4, 'v1.a.b.c')`,
        [made.ws, made.member.user, `${randomUUID()}@t.test`, [SEND]],
      );
      await c.query("commit");
    } catch (err) {
      await c.query("rollback");
      throw err;
    } finally {
      c.release();
    }
    await pool.query("insert into contacts (workspace_id, first_name, email) values ($1, 'Ann', 'ann@x.com')", [made.ws]);
    return made;
  };

  // Inserted directly as the owner so that ages can be set; decisions are applied with the same trigger rules as the app.
  const mkProposal = async (
    ws: string,
    o: { createdDaysAgo?: number; kind?: string; actionClass?: string; decided?: { status: "approved" | "rejected"; daysAgo: number; by: string; reason?: string } } = {},
  ) => {
    const made = await pool.query<{ id: string }>(
      `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote, created_at)
       values ($1, $2, $3, 'Send email to ann@x.com' || E'\\nSubject: Hello\\nBody text', 'message', $4, 'quote', $5) returning id`,
      [ws, o.actionClass ?? "external_send", JSON.stringify({ kind: o.kind ?? "send-mail" }), `msg-${randomUUID()}`, ago(o.createdDaysAgo ?? 0)],
    );
    const id = made.rows[0]?.id ?? "";
    if (o.decided) {
      await pool.query(
        "update proposals set status = $2, decided_by = $3, decided_at = $4, reject_reason = $5 where id = $1",
        [id, o.decided.status, o.decided.by, ago(o.decided.daysAgo), o.decided.reason ?? null],
      );
    }
    return id;
  };

  const mkMail = async (
    ws: string,
    proposalId: string,
    o: { status: "awaiting" | "queued" | "sending" | "sent" | "failed"; user: string | null; subject?: string; queuedDaysAgo?: number; finishedDaysAgo?: number; attempts?: number },
  ) => {
    const finished = o.status === "sent" || o.status === "failed";
    const queuedAt = o.status === "awaiting" ? null : ago(o.queuedDaysAgo ?? 0);
    const finishedAt = finished ? ago(o.finishedDaysAgo ?? 0) : null;
    const made = await pool.query<{ id: string }>(
      `insert into outbound_mail (workspace_id, proposal_id, from_user_id, to_emails, subject, body, status, attempts, error_code, queued_at, sent_at, finished_at)
       values ($1, $2, $3, array['ann@x.com'], $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
      [
        ws,
        proposalId,
        o.user,
        o.subject ?? "Hello",
        `Body of ${o.subject ?? "Hello"}`,
        o.status,
        o.attempts ?? (o.status === "sending" || finished ? 1 : 0),
        o.status === "failed" ? "send-rejected" : null,
        queuedAt,
        o.status === "sent" ? finishedAt : null,
        finishedAt,
      ],
    );
    return made.rows[0]?.id ?? "";
  };

  const mails = async (ws: string) =>
    (
      await withWorkspace(pool, ws, (c) =>
        c.query<MailRow>("select id, status, error_code, attempts, subject, body, sent_at, finished_at from outbound_mail order by created_at, id"),
      )
    ).rows;
  const mailOf = async (ws: string, id: string) => (await mails(ws)).find((m) => m.id === id);

  const proposalRows = async (ws: string) =>
    (
      await withWorkspace(pool, ws, (c) =>
        c.query<ProposalRow>("select id, status, summary, reject_reason, decided_by, decided_at from proposals order by created_at, id"),
      )
    ).rows;
  const proposalOf = async (ws: string, id: string) => (await proposalRows(ws)).find((p) => p.id === id);

  const maintain = (ws: string) => withWorkspace(pool, ws, (c) => maintainOutbox(c), SYSTEM);

  const listed = async () =>
    (await withAppRole(pool, (c) => c.query<{ id: string }>("select public.list_outbound_mail_workspaces() as id"))).rows.map((r) => r.id);

  const recorder = (answer: (subject: string) => Awaited<ReturnType<GmailSender["send"]>>) => {
    const calls: string[] = [];
    const sender: GmailSender = {
      send: async (input) => {
        calls.push(input.subject);
        await new Promise((resolve) => setTimeout(resolve, 40));
        return answer(input.subject);
      },
    };
    return { calls, sender };
  };

  it("DEC-73 a failure is final and concurrent passes send once", async () => {
    const { ws, member } = await mailbox();
    const rejected = await mkMail(ws, await mkProposal(ws), { status: "queued", user: member.user, subject: "reject-me", queuedDaysAgo: 0.003 });
    const stuck = await mkMail(ws, await mkProposal(ws), { status: "sending", user: member.user, subject: "stuck", queuedDaysAgo: 0.002 });
    const once = await mkMail(ws, await mkProposal(ws), { status: "queued", user: member.user, subject: "once", queuedDaysAgo: 0.001 });
    const { calls, sender } = recorder((subject) => (subject === "reject-me" ? { ok: false, code: "send-rejected" } : { ok: true }));

    await Promise.all([deliverQueued(pool, ws, deps(sender)), deliverQueued(pool, ws, deps(sender))]);
    await deliverQueued(pool, ws, deps(sender));

    expect(calls.filter((s) => s === "reject-me")).toHaveLength(1);
    expect(calls.filter((s) => s === "once")).toHaveLength(1);
    expect(calls).not.toContain("stuck");
    expect(await mailOf(ws, rejected)).toMatchObject({ status: "failed", error_code: "send-rejected", attempts: 1 });
    expect(await mailOf(ws, stuck)).toMatchObject({ status: "sending", error_code: null, attempts: 1, finished_at: null });
    const sentRow = await mailOf(ws, once);
    expect(sentRow).toMatchObject({ status: "sent", attempts: 1 });
    expect(sentRow?.sent_at).toBeInstanceOf(Date);
  });

  it("DEC-75 rejected and stale rows close", async () => {
    const { ws, member } = await mailbox();
    const rejectedProposal = await mkProposal(ws, { decided: { status: "rejected", daysAgo: 0, by: member.user, reason: "no" } });
    const awaiting = await mkMail(ws, rejectedProposal, { status: "awaiting", user: member.user, subject: "awaiting" });
    const staleQueued = await mkMail(ws, await mkProposal(ws), { status: "queued", user: member.user, subject: "stale-queued", queuedDaysAgo: 8 });
    const staleSending = await mkMail(ws, await mkProposal(ws), { status: "sending", user: member.user, subject: "stale-sending", queuedDaysAgo: 8 });
    const fresh = await mkMail(ws, await mkProposal(ws), { status: "queued", user: member.user, subject: "fresh", queuedDaysAgo: 1 });

    await maintain(ws);
    const first = await mails(ws);
    expect(await mailOf(ws, awaiting)).toMatchObject({ status: "failed", error_code: "not-approved" });
    expect(await mailOf(ws, staleQueued)).toMatchObject({ status: "failed", error_code: "abandoned" });
    expect(await mailOf(ws, staleSending)).toMatchObject({ status: "failed", error_code: "abandoned" });
    expect(await mailOf(ws, fresh)).toMatchObject({ status: "queued", error_code: null, finished_at: null });
    for (const id of [awaiting, staleQueued, staleSending]) expect((await mailOf(ws, id))?.finished_at).toBeInstanceOf(Date);

    await maintain(ws);
    expect(await mails(ws)).toEqual(first);

    // a closed row is never sent
    const { calls, sender } = recorder(() => ({ ok: true }));
    await deliverQueued(pool, ws, deps(sender));
    expect(calls).toEqual(["fresh"]);
  });

  it("DEC-76 old pending send proposals expire", async () => {
    const { ws, member } = await mailbox();
    const oldSend = await mkProposal(ws, { createdDaysAgo: 31 });
    const youngSend = await mkProposal(ws, { createdDaysAgo: 5 });
    const oldMove = await mkProposal(ws, { createdDaysAgo: 31, actionClass: "stage_move", kind: "stage-move" });
    const approvedOld = await mkProposal(ws, { createdDaysAgo: 31, decided: { status: "approved", daysAgo: 1, by: member.user } });

    await maintain(ws);
    const first = await proposalRows(ws);
    expect(await proposalOf(ws, oldSend)).toMatchObject({ status: "rejected", reject_reason: "expired", decided_by: null });
    expect((await proposalOf(ws, oldSend))?.decided_at).toBeInstanceOf(Date);
    expect(await proposalOf(ws, youngSend)).toMatchObject({ status: "pending", reject_reason: null });
    expect(await proposalOf(ws, oldMove)).toMatchObject({ status: "pending", reject_reason: null });
    expect(await proposalOf(ws, approvedOld)).toMatchObject({ status: "approved", reject_reason: null, decided_by: member.user });

    await maintain(ws);
    expect(await proposalRows(ws)).toEqual(first);

    // the app role cannot decide without decided_by except for an old send proposal with reason expired
    const reject = (id: string, reason: string) =>
      withWorkspace(pool, ws, (c) => c.query("update proposals set status = 'rejected', reject_reason = $2, decided_at = now() where id = $1", [id, reason]), SYSTEM);
    const anotherOld = await mkProposal(ws, { createdDaysAgo: 40 });
    await expect(reject(anotherOld, "no")).rejects.toMatchObject({ code: "23514" });
    await expect(reject(youngSend, "expired")).rejects.toMatchObject({ code: "23514" });
    await expect(reject(oldMove, "expired")).rejects.toMatchObject({ code: "23514" });
    expect((await proposalOf(ws, anotherOld))?.status).toBe("pending");
    expect((await proposalOf(ws, youngSend))?.status).toBe("pending");
    expect((await proposalOf(ws, oldMove))?.status).toBe("pending");
  });

  it("DEC-77 only old decided send summaries are redacted", async () => {
    const a = await mailbox();
    const b = await mailbox();
    const oldDecided = await mkProposal(a.ws, { createdDaysAgo: 40, decided: { status: "approved", daysAgo: 31, by: a.member.user } });
    const recentDecided = await mkProposal(a.ws, { createdDaysAgo: 40, decided: { status: "approved", daysAgo: 5, by: a.member.user } });
    const pending = await mkProposal(a.ws, { createdDaysAgo: 3 });
    const oldOther = await mkProposal(a.ws, { createdDaysAgo: 40, actionClass: "stage_move", kind: "stage-move", decided: { status: "approved", daysAgo: 31, by: a.member.user } });
    const otherWorkspace = await mkProposal(b.ws, { createdDaysAgo: 40, decided: { status: "approved", daysAgo: 31, by: b.member.user } });
    const before = await proposalRows(a.ws);
    const beforeB = await proposalRows(b.ws);

    const redacted = await withWorkspace(pool, a.ws, (c) => c.query<{ n: number }>("select public.redact_decided_send_proposals('30 days'::interval) as n"), SYSTEM);
    expect(redacted.rows[0]?.n).toBe(1);

    const after = await proposalRows(a.ws);
    expect((await proposalOf(a.ws, oldDecided))?.summary).toBe(REDACTED);
    for (const id of [recentDecided, pending, oldOther]) {
      expect(after.find((p) => p.id === id)).toEqual(before.find((p) => p.id === id));
    }
    expect(await proposalRows(b.ws)).toEqual(beforeB);
    expect((await proposalOf(b.ws, otherWorkspace))?.summary).not.toBe(REDACTED);

    // the app role cannot write a summary
    await expect(withWorkspace(pool, a.ws, (c) => c.query("update proposals set summary = 'changed' where id = $1", [pending]), SYSTEM)).rejects.toMatchObject({
      code: "42501",
    });
    expect((await proposalOf(a.ws, pending))?.summary).toBe(before.find((p) => p.id === pending)?.summary);
  });

  it("DEC-78 purge waits for redaction and listing follows the work", async () => {
    const waiting = await mailbox();
    const ready = await mailbox();
    const idle = await mailbox();
    // finished 31 days ago; one proposal was decided 20 days ago, the other 31 days ago
    const waitingMail = await mkMail(waiting.ws, await mkProposal(waiting.ws, { createdDaysAgo: 40, decided: { status: "approved", daysAgo: 20, by: waiting.member.user } }), {
      status: "sent",
      user: waiting.member.user,
      subject: "keep-me",
      queuedDaysAgo: 32,
      finishedDaysAgo: 31,
    });
    const readyMail = await mkMail(ready.ws, await mkProposal(ready.ws, { createdDaysAgo: 40, decided: { status: "approved", daysAgo: 31, by: ready.member.user } }), {
      status: "sent",
      user: ready.member.user,
      subject: "clear-me",
      queuedDaysAgo: 32,
      finishedDaysAgo: 31,
    });
    await mkMail(idle.ws, await mkProposal(idle.ws, { createdDaysAgo: 1, decided: { status: "approved", daysAgo: 1, by: idle.member.user } }), {
      status: "sent",
      user: idle.member.user,
      subject: "recent",
      queuedDaysAgo: 1,
      finishedDaysAgo: 0,
    });

    const lonePurge = (ws: string) =>
      withWorkspace(
        pool,
        ws,
        (c) =>
          c.query(
            `update outbound_mail set subject = null, body = null
              where status in ('sent', 'failed') and finished_at < now() - interval '30 days'
                and exists (select 1 from proposals p where p.id = outbound_mail.proposal_id and p.summary = $1)`,
            [REDACTED],
          ),
        SYSTEM,
      );

    let ids = await listed();
    expect(ids).toContain(waiting.ws);
    expect(ids).toContain(ready.ws);
    expect(ids).not.toContain(idle.ws);

    // the summary is not redacted yet: the lone purge clears nothing, the workspace stays listed
    await lonePurge(ready.ws);
    expect(await mailOf(ready.ws, readyMail)).toMatchObject({ subject: "clear-me", body: "Body of clear-me" });
    expect(await listed()).toContain(ready.ws);

    // maintenance redacts the summary first and then clears the text
    await maintain(ready.ws);
    expect((await proposalRows(ready.ws))[0]?.summary).toBe(REDACTED);
    expect(await mailOf(ready.ws, readyMail)).toMatchObject({ status: "sent", subject: null, body: null });

    // decided only 20 days ago: nothing is redacted, the text stays, the workspace stays listed
    await maintain(waiting.ws);
    expect((await proposalRows(waiting.ws))[0]?.summary).not.toBe(REDACTED);
    expect(await mailOf(waiting.ws, waitingMail)).toMatchObject({ subject: "keep-me", body: "Body of keep-me" });

    ids = await listed();
    expect(ids).toContain(waiting.ws);
    expect(ids).not.toContain(ready.ws);
    expect(ids).not.toContain(idle.ws);
  });

  it("DEC-79 audit and isolation", async () => {
    const a = await mailbox();
    const b = await mailbox();
    const rowA = await mkMail(a.ws, await mkProposal(a.ws), { status: "queued", user: a.member.user, subject: "A-secret-subject", queuedDaysAgo: 0.01 });
    await mkMail(b.ws, await mkProposal(b.ws), { status: "queued", user: b.member.user, subject: "B-fresh", queuedDaysAgo: 1 });
    await mkMail(b.ws, await mkProposal(b.ws), { status: "queued", user: b.member.user, subject: "B-stale", queuedDaysAgo: 8 });
    const beforeB = await mails(b.ws);
    const { calls, sender } = recorder(() => ({ ok: true }));

    await deliverQueued(pool, a.ws, deps(sender));
    expect(calls).toEqual(["A-secret-subject"]);
    expect(await mailOf(a.ws, rowA)).toMatchObject({ status: "sent" });
    const audit = (
      await withWorkspace(pool, a.ws, (c) =>
        c.query<{ actor_kind: string; actor_id: string | null; changed_columns: string[] }>(
          "select actor_kind, actor_id, changed_columns from audit_events where table_name = 'outbound_mail' and row_id = $1 and operation = 'update' order by id",
          [rowA],
        ),
      )
    ).rows;
    // the claim and the mark
    expect(audit).toHaveLength(2);
    for (const entry of audit) {
      expect(entry).toMatchObject({ actor_kind: "system", actor_id: null });
      expect(entry.changed_columns).toContain("status");
    }
    expect(JSON.stringify(audit)).not.toContain("A-secret-subject");
    expect(await mails(b.ws)).toEqual(beforeB);

    // no workspace set: nothing is seen, nothing changes
    await deliverQueued(pool, randomUUID(), deps(sender));
    await withAppRole(pool, (c) => maintainOutbox(c), SYSTEM);
    expect(calls).toEqual(["A-secret-subject"]);
    expect(await mails(b.ws)).toEqual(beforeB);

    // both definer functions refuse when their owner cannot bypass RLS, and the change is rolled back
    const refusedWith = async (fn: string, sql: string) => {
      const c = await pool.connect();
      try {
        await c.query("begin");
        const role = "nobypass_" + randomUUID().replace(/-/g, "").slice(0, 12);
        await c.query(`create role ${role} nosuperuser nobypassrls`);
        await c.query(`alter function ${fn} owner to ${role}`);
        await c.query("set local role mycrm_app");
        await c.query("select set_config('app.workspace_id', $1, true)", [a.ws]);
        try {
          await c.query(sql);
          return null;
        } catch (err) {
          return (err as { code?: string }).code ?? null;
        }
      } finally {
        await c.query("rollback");
        c.release();
      }
    };
    expect(await refusedWith("public.list_outbound_mail_workspaces()", "select public.list_outbound_mail_workspaces()")).toBe("42501");
    expect(await refusedWith("public.redact_decided_send_proposals(interval)", "select public.redact_decided_send_proposals('30 days'::interval)")).toBe("42501");
    expect(await listed()).toContain(b.ws);
  });
});
