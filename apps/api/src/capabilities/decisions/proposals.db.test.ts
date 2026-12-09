import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { createProposal, StaleProposalError, type ProposalInput } from "./index";
import { makeEnv, ran, registerTestHandlers } from "./proposals-kit.test";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("proposals (database)", () => {
  let pool: pg.Pool;
  const env = makeEnv(() => pool);
  const { person, newWorkspace, mk, send, row, markers } = env;

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    registerTestHandlers();
  });

  afterAll(async () => {
    if (!pool) return;
    await env.cleanup();
    await pool.end();
  });

  const input = (over: Partial<ProposalInput> = {}): ProposalInput => ({
    actionClass: "internal_write",
    payload: { kind: "marker", marker: "m" },
    summary: "Move Acme to won",
    sourceType: "message",
    sourceId: "msg-1",
    evidenceQuote: "Please move Acme to won",
    ...over,
  });

  it("a long mail quote is stored whole and an instruction id must be a lowercase uuid", async () => {
    const { ws, member } = await newWorkspace();
    const run = (i: ProposalInput) => withWorkspace(pool, ws, (c) => createProposal(c, i), person(member.user));
    const long = "y".repeat(5000);
    const mail = await run(input({ sourceId: `msg-${randomUUID()}`, evidenceQuote: long }));
    const stored = await withWorkspace(pool, ws, (c) =>
      c.query<{ evidence_quote: string }>("select evidence_quote from proposals where id = $1", [mail.id]),
    );
    expect(stored.rows[0]?.evidence_quote).toBe(long);
    await expect(
      run(input({ sourceType: "instruction", sourceId: randomUUID().toUpperCase(), evidenceQuote: "typed" })),
    ).rejects.toThrow();
  });

  it("DEC-30 a proposal needs evidence and a retried create makes one row", async () => {
    const { ws, member } = await newWorkspace();
    const run = (i: ProposalInput) => withWorkspace(pool, ws, (c) => createProposal(c, i), person(member.user));
    const dedupeKey = `dk-${randomUUID()}`;

    const first = await run(input({ dedupeKey, evidenceQuote: "  Please move Acme to won  " }));
    const again = await run(input({ dedupeKey, evidenceQuote: "  Please move Acme to won  " }));
    expect(again.id).toBe(first.id);

    const long500 = "x".repeat(500);
    const instruction = await run(input({ sourceType: "instruction", sourceId: randomUUID(), evidenceQuote: long500 }));
    await expect(run(input({ sourceId: "   " }))).rejects.toThrow();
    await expect(run(input({ evidenceQuote: "   " }))).rejects.toThrow();
    await expect(
      run(input({ sourceType: "instruction", sourceId: randomUUID(), evidenceQuote: "x".repeat(501) })),
    ).rejects.toThrow();
    await expect(
      withWorkspace(
        pool,
        ws,
        (c) =>
          c.query(
            `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote)
             values ($1, 'internal_write', '{}', 's', 'instruction', 'abc', 'typed')`,
            [ws],
          ),
        person(member.user),
      ),
    ).rejects.toMatchObject({ code: "23514" });

    const rows = await withWorkspace(pool, ws, (c) =>
      c.query<{ id: string; status: string; evidence_quote: string; dedupe_key: string | null }>(
        "select id, status, evidence_quote, dedupe_key from proposals",
      ),
    );
    expect(rows.rows).toHaveLength(2);
    const byKey = rows.rows.filter((r) => r.dedupe_key === dedupeKey);
    expect(byKey).toEqual([
      { id: first.id, status: "pending", evidence_quote: "Please move Acme to won", dedupe_key: dedupeKey },
    ]);
    expect(rows.rows.find((r) => r.id === instruction.id)?.evidence_quote).toBe(long500);

    const audit = await withWorkspace(pool, ws, (c) =>
      c.query<{ row_id: string }>(
        "select row_id from audit_events where table_name = 'proposals' and operation = 'insert'",
      ),
    );
    expect(audit.rows.map((r) => r.row_id).sort()).toEqual([first.id, instruction.id].sort());
  });

  it("DEC-32 approve runs the handler once and ends done, external send included", async () => {
    const { ws, member, member2, admin } = await newWorkspace();
    const internal = await mk(ws, member.user);
    const external = await mk(ws, member.user, { actionClass: "external_send" });
    const racing = await mk(ws, member.user);

    for (const p of [internal, external]) {
      const res = await send("POST", `/proposals/${p.id}/approve`, member.cookie);
      expect(res.status).toBe(200);
    }
    for (const p of [internal, external]) {
      const stored = await row(ws, p.id);
      expect(stored?.status).toBe("done");
      expect(stored?.decided_by).toBe(member.user);
      expect(stored?.decided_at).not.toBeNull();
      expect(await markers(ws, p.marker)).toBe(1);
    }

    const both = await Promise.all([
      send("POST", `/proposals/${racing.id}/approve`, member2.cookie),
      send("POST", `/proposals/${racing.id}/approve`, admin.cookie),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const loser = both.find((r) => r.status === 409);
    expect(await loser?.json()).toMatchObject({ error: "not_pending" });
    expect(await markers(ws, racing.marker)).toBe(1);
    expect(ran[racing.marker]).toBe(1);
  });

  it("DEC-33 handler failure, missing handler and refused admission change nothing, a stale proposal is rejected", async () => {
    const { ws, member } = await newWorkspace();
    const throws = await mk(ws, member.user, { kind: "throw" });
    const noHandler = await mk(ws, member.user, { actionClass: "merge" });
    const deleting = await mk(ws, member.user, { actionClass: "delete" });
    const stale = await mk(ws, member.user, { kind: "stale" });

    const answer = async (id: string) => {
      const res = await send("POST", `/proposals/${id}/approve`, member.cookie);
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    expect((await answer(throws.id)).status).toBe(503);
    expect((await answer(noHandler.id)).status).toBe(409);
    expect((await answer(deleting.id)).status).toBe(403);
    for (const p of [throws, noHandler, deleting]) {
      const stored = await row(ws, p.id);
      expect(stored?.status).toBe("pending");
      expect(stored?.decided_by).toBeNull();
      expect(await markers(ws, p.marker)).toBe(0);
    }

    const staleAnswer = await answer(stale.id);
    expect(staleAnswer.status).toBe(409);
    expect(staleAnswer.body).toMatchObject({ error: "stale", reason: "stage-changed" });
    const stored = await row(ws, stale.id);
    expect(stored?.status).toBe("rejected");
    expect(stored?.decided_by).toBe(member.user);
    expect(stored?.decided_at).not.toBeNull();
    expect(stored?.reject_reason).toBe("stage-changed");
    expect(await markers(ws, stale.marker)).toBe(0);

    expect(() => new StaleProposalError("Stage changed")).toThrow(TypeError);
  });

  it("DEC-35 a batch isolates failures", async () => {
    const { ws, member } = await newWorkspace();
    const ps = [
      await mk(ws, member.user),
      await mk(ws, member.user, { kind: "throw" }),
      await mk(ws, member.user),
      await mk(ws, member.user, { kind: "stale" }),
    ];
    const ids = [...ps.map((p) => p.id), ps[0]?.id];
    const res = await send("POST", "/proposals/approve", member.cookie, { ids });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { results: { id: string; outcome: string }[] };
    expect(body.results).toEqual([
      { id: ps[0]?.id, outcome: "done" },
      { id: ps[1]?.id, outcome: "failed" },
      { id: ps[2]?.id, outcome: "done" },
      { id: ps[3]?.id, outcome: "stale" },
    ]);
    expect((await row(ws, ps[1]?.id ?? ""))?.status).toBe("pending");
    const fourth = await row(ws, ps[3]?.id ?? "");
    expect(fourth?.status).toBe("rejected");
    expect(fourth?.reject_reason).toBe("stage-changed");
    expect(ran[ps[0]?.marker ?? ""]).toBe(1);
    expect(await markers(ws, ps[0]?.marker ?? "")).toBe(1);

    const other = [await mk(ws, member.user), await mk(ws, member.user)];
    const rejected = await send("POST", "/proposals/reject", member.cookie, { ids: other.map((p) => p.id) });
    expect(rejected.status).toBe(200);
    expect(((await rejected.json()) as { results: { outcome: string }[] }).results.map((r) => r.outcome)).toEqual([
      "rejected",
      "rejected",
    ]);
  });

  it("DEC-37 body fields are ignored", async () => {
    const { ws, member, admin } = await newWorkspace();
    const other = await newWorkspace();
    const p = await mk(ws, member.user);
    const res = await send("POST", `/proposals/${p.id}/reject`, member.cookie, {
      decided_by: admin.user,
      decidedBy: admin.user,
      decided_at: "2000-01-01T00:00:00Z",
      decidedAt: "2000-01-01T00:00:00Z",
      workspace_id: other.ws,
      workspaceId: other.ws,
      status: "approved",
    });
    expect(res.status).toBe(200);
    const stored = await row(ws, p.id);
    expect(stored?.decided_by).toBe(member.user);
    expect(stored?.fresh).toBe(true);
    expect(stored?.workspace_id).toBe(ws);
    expect(stored?.status).toBe("rejected");
  });

  it("DEC-38 another workspace and no tenant see nothing, and a done row cannot be reopened or rewritten", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const done = await mk(a.ws, a.member.user);
    const pending = await mk(a.ws, a.member.user, { quote: "keep this quote" });
    const foreign = await mk(b.ws, b.member.user);
    expect((await send("POST", `/proposals/${done.id}/approve`, a.member.cookie)).status).toBe(200);

    const seen = await withWorkspace(pool, a.ws, (c) => c.query<{ id: string }>("select id from proposals"));
    expect(seen.rows.map((r) => r.id).sort()).toEqual([done.id, pending.id].sort());
    const crossUpdate = await withWorkspace(
      pool,
      a.ws,
      (c) => c.query("update proposals set status = 'rejected', decided_by = $2, decided_at = now() where id = $1", [foreign.id, a.member.user]),
      person(a.member.user),
    );
    expect(crossUpdate.rowCount).toBe(0);
    expect((await row(b.ws, foreign.id))?.status).toBe("pending");

    const none = await withAppRole(pool, (c) => c.query("select id from proposals"));
    expect(none.rowCount).toBe(0);
    const noneUpdate = await withAppRole(pool, (c) => c.query("update proposals set status = 'done'"));
    expect(noneUpdate.rowCount).toBe(0);

    const attempt = (sql: string, params: unknown[]) =>
      withWorkspace(pool, a.ws, (c) => c.query(sql, params), person(a.member.user));
    await expect(attempt("update proposals set status = 'pending' where id = $1", [done.id])).rejects.toMatchObject({
      code: "23514",
    });
    await expect(
      attempt("update proposals set reject_reason = 'stage-changed' where id = $1", [done.id]),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(attempt(`update proposals set payload = '{}' where id = $1`, [done.id])).rejects.toMatchObject({
      code: "42501",
    });
    await expect(attempt("update proposals set evidence_quote = 'changed' where id = $1", [done.id])).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      attempt(
        "update proposals set status = 'rejected', decided_by = $2, decided_at = now(), reject_reason = 'Stage changed!' where id = $1",
        [pending.id, a.member.user],
      ),
    ).rejects.toMatchObject({ code: "23514" });

    const after = await row(a.ws, done.id);
    expect(after?.status).toBe("done");
    expect(after?.reject_reason).toBeNull();
    expect(after?.evidence_quote).toBe(`quote ${done.marker}`);
    const still = await row(a.ws, pending.id);
    expect(still?.status).toBe("pending");
    expect(still?.reject_reason).toBeNull();
    expect(still?.evidence_quote).toBe("keep this quote");
  });
});
