import type { VerifiedRecipients } from "@mycrm/shared";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { deliverQueued, runDeliveryTick, type DeliveryDeps, type GmailSender } from "./index";

const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const KNOWN = new Set(["ann@x.com"]);
const CODES = ["scope-missing", "recipient-unknown", "invalid-message", "token-failed", "send-rejected", "send-unavailable", "abandoned", "not-approved"];

type Row = {
  id: string;
  workspace_id: string;
  proposal_id: string;
  from_user_id: string | null;
  to_emails: string[];
  subject: string | null;
  body: string | null;
  status: string;
  attempts: number;
  error_code: string | null;
  queued_at: Date;
  sent_at: Date | null;
  finished_at: Date | null;
};

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const WS_A = "aaaaaaaa-0000-4000-8000-000000000001";
const WS_B = "bbbbbbbb-0000-4000-8000-000000000002";

// An in-memory stand-in for the pool: it understands the statements delivery issues by their status words, honours
// begin/commit/rollback, and applies the guards the real SQL has (`where status = ...`).
function fakeDb(rows: Row[]) {
  const state = { rows, open: 0, listed: [] as string[], maintained: [] as string[], failWorkspace: null as string | null };
  const norm = (sql: string) => sql.toLowerCase().replace(/\s+/g, " ").replace(/\s*=\s*/g, "=");
  const pool = {
    connect: async () => {
      let ws = "";
      let snapshot: Row[] | null = null;
      const client = {
        release: () => undefined,
        query: async (rawSql: string, params: unknown[] = []) => {
          const sql = norm(rawSql);
          const done = (found: Row[]) => ({ rows: found.map((r) => ({ ...r })), rowCount: found.length, command: "UPDATE" });
          if (sql === "begin") {
            state.open++;
            snapshot = state.rows.map((r) => ({ ...r }));
            return done([]);
          }
          if (sql === "commit" || sql === "rollback") {
            if (snapshot) {
              state.open--;
              if (sql === "rollback") state.rows = snapshot;
              snapshot = null;
            }
            return { ...done([]), command: sql.toUpperCase() };
          }
          if (sql.includes("set_config('app.workspace_id'")) {
            ws = String(params[0]);
            if (state.failWorkspace === ws) throw new Error(`boom while sending SECRET-SUBJECT SECRET-BODY`);
            return done([]);
          }
          if (sql.includes("set_config")) return done([]);
          if (sql.includes("current_setting('app.workspace_id'")) return { rows: [{ id: ws, ok: true }], rowCount: 1, command: "SELECT" };
          if (sql.includes("list_outbound_mail_workspaces")) {
            const listed = state.listed.map((id) => ({ id, workspace_id: id, list_outbound_mail_workspaces: id }));
            return { rows: listed, rowCount: listed.length, command: "SELECT" };
          }
          if (sql.includes("redact_decided_send_proposals")) {
            state.maintained.push(ws);
            return { rows: [{ redact_decided_send_proposals: 0, redact: 0, n: 0, count: 0 }], rowCount: 1, command: "SELECT" };
          }
          if (sql.startsWith("select") && sql.includes("outbound_mail") && sql.includes("'queued'")) {
            const limit = /limit (\d+|\$\d+)/.exec(sql)?.[1];
            const cap = limit === undefined ? Infinity : limit.startsWith("$") ? Number(params[Number(limit.slice(1)) - 1]) : Number(limit);
            const found = state.rows
              .filter((r) => r.workspace_id === ws && r.status === "queued")
              .sort((x, y) => x.queued_at.getTime() - y.queued_at.getTime() || (x.id < y.id ? -1 : 1))
              .slice(0, cap);
            return done(found);
          }
          if (sql.startsWith("update") && sql.includes("outbound_mail")) {
            const target = state.rows.find((r) => r.id === params[0] && r.workspace_id === ws);
            const guard = /where .*status='(\w+)'/.exec(sql)?.[1];
            const set = /set status='(\w+)'/.exec(sql)?.[1];
            if (!target || !set || (guard && target.status !== guard)) return done([]);
            target.status = set;
            if (set === "sending") target.attempts++;
            if (set === "sent") target.sent_at = new Date();
            if (set === "sent" || set === "failed") target.finished_at = new Date();
            if (set === "failed") target.error_code = CODES.find((c) => sql.includes(`'${c}'`) || params.includes(c)) ?? null;
            return done([target]);
          }
          return { rows: [], rowCount: 0, command: "SELECT" };
        },
      };
      return client;
    },
    on: () => undefined,
  };
  return { state, pool: pool as unknown as pg.Pool };
}

const row = (n: number, over: Partial<Row> = {}): Row => ({
  id: uuid(n),
  workspace_id: WS_A,
  proposal_id: uuid(1000 + n),
  from_user_id: uuid(2000 + n),
  to_emails: ["ann@x.com"],
  subject: `Subject ${n}`,
  body: `Body ${n}`,
  status: "queued",
  attempts: 0,
  error_code: null,
  queued_at: new Date(Date.UTC(2026, 0, 1, 0, n % 5)),
  sent_at: null,
  finished_at: null,
  ...over,
});

function setup(rows: Row[], over: { send?: GmailSender["send"]; hasScope?: DeliveryDeps["hasScope"] } = {}) {
  const db = fakeDb(rows);
  const order: string[] = [];
  const sent: { workspaceId: string; userId: string; to: VerifiedRecipients; subject: string; body: string }[] = [];
  const openAtSend: number[] = [];
  const statusAtSend: string[] = [];
  const send: GmailSender["send"] =
    over.send ??
    (async (input) => {
      order.push("send");
      openAtSend.push(db.state.open);
      statusAtSend.push(db.state.rows.find((r) => r.subject === input.subject)?.status ?? "?");
      sent.push(input);
      return { ok: true };
    });
  const sender = { send: vi.fn(send) } as GmailSender;
  const scopeCalls: (string | null)[] = [];
  const lookedUp: string[][] = [];
  const lines: string[] = [];
  const deps: DeliveryDeps = {
    sender,
    hasScope: over.hasScope ?? (async (_c, userId, scope) => {
      scopeCalls.push(userId);
      expect(scope).toBe(SEND_SCOPE);
      return true;
    }),
    contactLookup: {
      contactEmails: async (_c, emails) => {
        order.push("guard");
        lookedUp.push(emails);
        if (emails.includes("broken@x.com")) throw new Error("lookup down");
        return emails.filter((e) => KNOWN.has(e));
      },
      recordRefusedSend: async () => undefined,
    },
    report: (line) => lines.push(line),
  };
  return { ...db, deps, sender, order, sent, openAtSend, statusAtSend, scopeCalls, lookedUp, lines };
}

const byId = (rows: Row[], n: number) => rows.find((r) => r.id === uuid(n));

describe("outbound mail delivery", () => {
  it("DEC-70 a queued row is sent once and marked sent", async () => {
    const t = setup([row(1)]);
    await deliverQueued(t.pool, WS_A, t.deps);
    await deliverQueued(t.pool, WS_A, t.deps);

    // the guard runs before the sender, once, on the stored recipients
    expect(t.lookedUp).toEqual([["ann@x.com"]]);
    expect(t.order).toEqual(["guard", "send"]);
    expect(t.sent).toEqual([{ workspaceId: WS_A, userId: uuid(2001), to: ["ann@x.com"], subject: "Subject 1", body: "Body 1" }]);
    // the claim was committed before the sender was called
    expect(t.openAtSend).toEqual([0]);
    expect(t.statusAtSend).toEqual(["sending"]);
    const stored = byId(t.state.rows, 1);
    expect(stored).toMatchObject({ status: "sent", attempts: 1, error_code: null });
    expect(stored?.sent_at).toBeInstanceOf(Date);
    expect(stored?.finished_at).toBeInstanceOf(Date);
  });

  it("DEC-71 the cap holds and one workspace's error does not stop the others", async () => {
    // 25 rows in A with ties on queued_at (minute = n % 5), inserted out of order; one in B
    const aRows = Array.from({ length: 25 }, (_, i) => row(i + 10));
    const rows = [...aRows].reverse().concat(row(900, { workspace_id: WS_B }));
    const t = setup(rows);
    t.state.listed = [WS_A, WS_B];
    t.state.failWorkspace = WS_A;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warns = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await runDeliveryTick(t.pool, t.deps);

    expect(byId(t.state.rows, 900)?.status).toBe("sent");
    expect(t.state.rows.filter((r) => r.workspace_id === WS_A).every((r) => r.status === "queued")).toBe(true);
    const text = (v: unknown): string => (v instanceof Error ? `${v.message} ${v.stack ?? ""}` : typeof v === "string" ? v : JSON.stringify(v));
    const logged = [...t.lines, ...errors.mock.calls.flat().map(text), ...warns.mock.calls.flat().map(text)].join("\n");
    expect(logged).toContain(WS_A);
    expect(logged).not.toContain("SECRET");
    expect(logged).not.toContain("Subject");
    expect(logged).not.toContain("Body");

    // a pass for A alone: exactly 20 rows in (queued_at, id) order
    t.state.failWorkspace = null;
    t.sent.length = 0;
    await deliverQueued(t.pool, WS_A, t.deps);
    const expected = [...aRows]
      .sort((x, y) => x.queued_at.getTime() - y.queued_at.getTime() || (x.id < y.id ? -1 : 1))
      .slice(0, 20)
      .map((r) => r.subject);
    expect(t.sent.map((s) => s.subject)).toEqual(expected);
    expect(t.state.rows.filter((r) => r.workspace_id === WS_A && r.status === "queued")).toHaveLength(5);
    expect(t.state.rows.filter((r) => r.workspace_id === WS_A && r.status === "sent")).toHaveLength(20);

    // no sender: maintenance runs for every listed workspace and nothing is sent
    t.sent.length = 0;
    t.state.maintained.length = 0;
    await runDeliveryTick(t.pool, { hasScope: t.deps.hasScope, contactLookup: t.deps.contactLookup, report: t.deps.report });
    expect([...t.state.maintained].sort()).toEqual([WS_A, WS_B]);
    expect(t.sent).toHaveLength(0);
    expect(t.state.rows.filter((r) => r.workspace_id === WS_A && r.status === "queued")).toHaveLength(5);
    errors.mockRestore();
    warns.mockRestore();
  });

  it("DEC-72 a lost scope or a stranger fails the row and a broken check holds it", async () => {
    const lost = uuid(2001);
    const broken = uuid(2002);
    const rows = [
      row(1),
      row(2),
      row(3, { from_user_id: null }),
      row(4, { to_emails: ["stranger@x.com"] }),
      row(5, { to_emails: ["broken@x.com"] }),
    ];
    const scopeCalls: (string | null)[] = [];
    const t = setup(rows, {
      hasScope: async (_c, userId, scope) => {
        scopeCalls.push(userId);
        expect(scope).toBe(SEND_SCOPE);
        if (userId === lost) return false;
        if (userId === broken) throw new Error("scope check down");
        return true;
      },
    });

    await deliverQueued(t.pool, WS_A, t.deps);

    expect(byId(t.state.rows, 1)).toMatchObject({ status: "failed", error_code: "scope-missing" });
    expect(byId(t.state.rows, 2)).toMatchObject({ status: "queued", error_code: null, finished_at: null });
    expect(byId(t.state.rows, 3)).toMatchObject({ status: "failed", error_code: "scope-missing" });
    expect(byId(t.state.rows, 4)).toMatchObject({ status: "failed", error_code: "recipient-unknown" });
    expect(byId(t.state.rows, 5)).toMatchObject({ status: "queued", error_code: null, finished_at: null });
    expect(byId(t.state.rows, 4)?.finished_at).toBeInstanceOf(Date);
    // the row without a sender user never reaches the scope check
    expect(scopeCalls).not.toContain(null);
    expect(scopeCalls).not.toContain(undefined);
    expect(t.sender.send).not.toHaveBeenCalled();
    expect(t.state.open).toBe(0);
  });
});
