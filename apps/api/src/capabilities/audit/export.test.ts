import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import { csvCell } from "./export";
import type { AuditExportRow, AuditStore } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const workspaceId = randomUUID();
const adminId = randomUUID();

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

type World = { role: string; plan?: string; planFails?: boolean; insertFails?: boolean };

function fakePool(world: World, inserts: string[] = []): pg.Pool {
  const client = {
    query: async (sql: string) => {
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: randomUUID(), user_id: adminId, workspace_id: workspaceId, role: world.role }] };
      }
      if (/\bplan\b[^;]*\bfrom\s+workspaces\b/i.test(sql)) {
        if (world.planFails) throw new Error("plan read down");
        return { rows: [{ plan: world.plan ?? "free" }] };
      }
      if (/insert into audit_events/i.test(sql)) {
        if (world.insertFails) throw new Error("insert down");
        inserts.push(sql);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], command: sql.trim().toLowerCase() === "commit" ? "COMMIT" : "SELECT" };
    },
    release: () => undefined,
  };
  return { connect: async () => client } as unknown as pg.Pool;
}

const row = (n: number, over: Partial<AuditExportRow> = {}): AuditExportRow => ({
  id: String(n),
  time: `2026-03-02T10:00:${String(n % 60).padStart(2, "0")}.000000Z`,
  actor_kind: "person",
  actor_id: adminId,
  action: "update",
  record_type: "contacts",
  record_id: `rec-${n}`,
  ...over,
});

type Store = AuditStore & { exportBatch: ReturnType<typeof vi.fn> };

const makeStore = (batches: (AuditExportRow[] | Error)[] = []): Store => {
  let call = 0;
  return {
    list: async () => [],
    exportBatch: vi.fn(async () => {
      const next = batches[call] ?? [];
      call += 1;
      if (next instanceof Error) throw next;
      return next;
    }),
  };
};

const build = (world: World, store: AuditStore, inserts: string[] = []) =>
  createApp({ dbReady: async () => true, workspaces: { pool: fakePool(world, inserts), session: config }, audit: { store } });

const call = (app: ReturnType<typeof build>, query: string, withCookie = true) =>
  app.request(`/audit/export?${query}`, { headers: withCookie ? { cookie: cookie() } : {} });

const RANGE = "from=2026-03-02&to=2026-03-09";

// minimal RFC 4180 reader for the assertions
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch === '"' && text.charAt(i + 1) === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cur.push(cell);
      cell = "";
    } else if (ch === "\r" && text.charAt(i + 1) === "\n") {
      cur.push(cell);
      rows.push(cur);
      cur = [];
      cell = "";
      i += 1;
    } else cell += ch;
  }
  if (cell !== "" || cur.length > 0) {
    cur.push(cell);
    rows.push(cur);
  }
  return rows;
}

describe("audit export (unit)", () => {
  it("PLN-27 other plans and roles are refused before any read", async () => {
    const store = makeStore([[row(1)]]);
    const inserts: string[] = [];
    const cases: { name: string; world: World; auth: boolean; status: number; error?: string }[] = [
      { name: "free admin", world: { role: "admin", plan: "free" }, auth: true, status: 403, error: "plan_limit" },
      { name: "pro admin", world: { role: "admin", plan: "pro" }, auth: true, status: 403, error: "plan_limit" },
      { name: "team member", world: { role: "member", plan: "team" }, auth: true, status: 403, error: "forbidden" },
      { name: "team viewer", world: { role: "viewer", plan: "team" }, auth: true, status: 403, error: "forbidden" },
      { name: "anonymous", world: { role: "admin", plan: "team" }, auth: false, status: 401 },
      { name: "plan unreadable", world: { role: "admin", plan: "team", planFails: true }, auth: true, status: 503, error: "unavailable" },
    ];
    for (const c of cases) {
      const res = await call(build(c.world, store, inserts), RANGE, c.auth);
      expect([c.name, res.status]).toEqual([c.name, c.status]);
      if (c.error) expect(await res.json()).toEqual({ error: c.error });
    }
    expect(store.exportBatch).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(0);
  });

  it("PLN-28 range limits", async () => {
    const store = makeStore();
    const app = build({ role: "admin", plan: "team" }, store);
    const bad = [
      "from=2026-03-02",
      "from=yesterday&to=2026-03-09",
      "from=2026-03-09&to=2026-03-02",
      "from=2026-03-01T00:00:00Z&to=2026-04-01T00:00:01Z", // 31 days and 1 second
    ];
    for (const query of bad) {
      const res = await call(app, query);
      expect([query, res.status]).toEqual([query, 400]);
      expect(await res.json()).toEqual({ error: "invalid_request" });
    }
    expect(store.exportBatch).not.toHaveBeenCalled();

    // 2026-03-01 + 31 days = 2026-04-01 (March has 31 days)
    const ok = await call(app, "from=2026-03-01T00:00:00Z&to=2026-04-01T00:00:00Z");
    expect(ok.status).toBe(200);
    await ok.text();
  });

  it("PLN-29 columns are fixed and cells are safe", async () => {
    expect(csvCell('=cmd,"x"')).toBe(`"'=cmd,""x"""`);
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell("@home")).toBe("'@home");
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell("a,b")).toBe('"a,b"');

    // a store that leaks more than the six columns must still not reach the file
    const leaky = { ...row(1, { record_id: '=cmd,"x"' }), actor_name: "Ada Lovelace", actor_email: "ada@leak.test", changed_columns: ["secret_col"] };
    const store = makeStore([[leaky as AuditExportRow, row(2, { actor_kind: "system", actor_id: null })]]);
    const res = await call(build({ role: "admin", plan: "team" }, store), RANGE);
    expect(res.status).toBe(200);
    const body = await res.text();
    const rows = parseCsv(body);
    expect(rows[0]).toEqual(["time", "actor_kind", "actor_id", "action", "record_type", "record_id"]);
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toHaveLength(6);
    expect(rows[1]?.[5]).toBe(`'=cmd,"x"`);
    for (const secretText of ["Ada Lovelace", "ada@leak.test", "secret_col"]) expect(body).not.toContain(secretText);
  });

  it("PLN-31 failures fail closed and a working export is recorded", async () => {
    // a working export is recorded once, as the admin
    const inserts: string[] = [];
    const works = await call(build({ role: "admin", plan: "team" }, makeStore([[row(1)]]), inserts), RANGE);
    expect(works.status).toBe(200);
    await works.text();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toContain("audit_export");

    // the audit insert fails: 503, no CSV, nothing read
    const readStore = makeStore([[row(1)]]);
    const noInsert = await call(build({ role: "admin", plan: "team", insertFails: true }, readStore), RANGE);
    expect(noInsert.status).toBe(503);
    expect(await noInsert.text()).toBe('{"error":"unavailable"}');
    expect(readStore.exportBatch).not.toHaveBeenCalled();

    // the first batch fails: 503, no header row
    const firstFails = await call(build({ role: "admin", plan: "team" }, makeStore([new Error("boom-secret")])), RANGE);
    expect(firstFails.status).toBe(503);
    const failedBody = await firstFails.text();
    expect(failedBody).toBe('{"error":"unavailable"}');
    expect(failedBody).not.toContain("actor_kind");

    // the second batch fails: the body stream errors after the first rows, with no error text in it
    const full = Array.from({ length: 1000 }, (_, i) => row(i + 1));
    const store = makeStore([full, new Error("boom-secret")]);
    const res = await call(build({ role: "admin", plan: "team" }, store), RANGE);
    expect(res.status).toBe(200);
    const reader = res.body?.getReader();
    expect(reader).toBeDefined();
    let seen = "";
    let failed = false;
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const part = await reader?.read();
        if (!part || part.done) break;
        seen += decoder.decode(part.value, { stream: true });
      }
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
    expect(seen.startsWith("time,actor_kind")).toBe(true);
    expect(seen).toContain("rec-1000");
    expect(seen).not.toContain("boom-secret");
    expect(store.exportBatch).toHaveBeenCalledTimes(2);
  });
});
