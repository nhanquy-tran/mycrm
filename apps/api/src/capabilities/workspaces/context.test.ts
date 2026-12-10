import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { withAppRole, withWorkspace } from "./context";

const A = "11111111-1111-4111-8111-111111111111";

function fakePool(opts: { rollbackFails?: boolean; commitCommand?: string } = {}) {
  const sql: string[] = [];
  const release = vi.fn();
  const client = {
    query: vi.fn(async (text: string) => {
      const t = text.trim().toLowerCase();
      sql.push(t);
      if (opts.rollbackFails && t === "rollback") throw new Error("rollback failed");
      const command = t === "commit" ? (opts.commitCommand ?? "COMMIT") : t === "rollback" ? "ROLLBACK" : "SELECT";
      return { rows: [], rowCount: 0, command };
    }),
    release,
  };
  const connect = vi.fn(async () => client);
  return { pool: { connect } as unknown as pg.Pool, connect, release, sql };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

type Hit = { rule: string; file: string };

const POOL_CALL = /\b\w*(pool|db)\w*\s*\.\s*(query|connect)\s*(<[^>]*>)?\s*\(/i;
const SQL_RULES: [string, RegExp][] = [
  ["reset-role", /reset\s+role/i],
  ["set-role", /set\s+(local\s+)?role/i],
  ["set-session-authorization", /set\s+session\s+authorization/i],
  ["set-app-setting", /set_config\(\s*'app\.workspace_id'|set\s+(local\s+)?app\.workspace_id/i],
];

function scanSource(text: string, file: string): Hit[] {
  const hits: Hit[] = [];
  if (POOL_CALL.test(text)) hits.push({ rule: "pool-call", file });
  for (const [rule, re] of SQL_RULES) if (re.test(text)) hits.push({ rule, file });
  for (const m of text.matchAll(/import\s+([^;]*?)\s+from\s+["']([^"']+)["']/g)) {
    const clause = (m[1] ?? "").trim();
    if (/^type\s/.test(clause)) continue;
    const specifiers = clause.includes("{") ? clause.slice(clause.indexOf("{") + 1, clause.lastIndexOf("}")).split(",") : [];
    const valueSpecifiers = specifiers.map((s) => s.trim()).filter((s) => s !== "" && !/^type\s/.test(s));
    if (valueSpecifiers.some((s) => /^createPool\b/.test(s))) hits.push({ rule: "create-pool-import", file });
    const hasDefaultOrNamespace = clause !== "" && !clause.startsWith("{");
    if (m[2] === "pg" && (hasDefaultOrNamespace || valueSpecifiers.length > 0)) hits.push({ rule: "pg-import", file });
  }
  return hits;
}

const CONTEXT = "api/src/capabilities/workspaces/context.ts";
// each entry: the one reason the file may do what the rule forbids
const ALLOWLIST: Record<string, string[]> = {
  "pool-call": [CONTEXT, "api/src/capabilities/workspaces/plan.ts"], // helpers own pool.connect; setPlan is an operator-only owner-role write (mycrm_app has no update grant on workspaces.plan)
  "reset-role": [CONTEXT],
  "set-role": [CONTEXT], // set local role mycrm_app
  "set-session-authorization": [CONTEXT],
  "set-app-setting": [CONTEXT], // set_config('app.workspace_id', ...)
  "create-pool-import": ["api/src/main.ts", "worker/src/main.ts", "api/src/capabilities/plans/cli.ts"], // entry points build the owner pool; plan:set is an operator command entry point
  "pg-import": [],
};

describe("workspace context", () => {
  it("WSP-08 rejects a workspace id that is not a uuid without querying", async () => {
    const { pool, connect } = fakePool();
    await expect(withWorkspace(pool, "not-a-uuid", async () => 1)).rejects.toThrow(/uuid/i);
    expect(connect).not.toHaveBeenCalled();
  });

  it("WSP-09 an error inside the context rolls back and releases the connection", async () => {
    const { pool, release, sql } = fakePool({ rollbackFails: true });
    await expect(
      withWorkspace(pool, A, async () => {
        throw new Error("callback failed");
      }),
    ).rejects.toThrow("callback failed");
    expect(sql).toContain("rollback");
    expect(sql).not.toContain("commit");
    expect(release).toHaveBeenCalledTimes(1);
    expect(release.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  });

  it("WSP-09 a successful rollback releases the connection for reuse", async () => {
    const { pool, release, sql } = fakePool();
    await expect(
      withWorkspace(pool, A, async () => {
        throw new Error("callback failed");
      }),
    ).rejects.toThrow("callback failed");
    expect(sql).toContain("rollback");
    expect(release).toHaveBeenCalledTimes(1);
    expect(release.mock.calls[0]).toHaveLength(0);
  });

  it("WSP-09 a commit that reports ROLLBACK rejects", async () => {
    for (const run of [
      (pool: pg.Pool) => withWorkspace(pool, A, async () => "value"),
      (pool: pg.Pool) => withAppRole(pool, async () => "value"),
    ]) {
      const { pool, release } = fakePool({ commitCommand: "ROLLBACK" });
      let result: unknown;
      let error: unknown;
      try {
        result = await run(pool);
      } catch (e) {
        error = e;
      }
      expect(result).toBeUndefined();
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/rolled back/i);
      expect(release).toHaveBeenCalledTimes(1);
    }
  });

  it("WSP-03 no API module queries the pool outside the context helpers", () => {
    const appsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
    const roots = [join(appsDir, "api", "src"), join(appsDir, "worker", "src")];
    const hits = roots
      .flatMap((root) => sourceFiles(root))
      .flatMap((f) => scanSource(readFileSync(f, "utf8"), relative(appsDir, f).split("\\").join("/")))
      .filter((h) => !(ALLOWLIST[h.rule] ?? []).includes(h.file));
    expect(hits).toEqual([]);
  });

  it("WSP-03 the bypass scan flags each forbidden form", () => {
    const f = "api/src/other.ts";
    const flagged: [string, string][] = [
      ['pool.query<Row>("select 1")', "pool-call"],
      ["ownerDb . connect()", "pool-call"],
      ['import { createPool } from "@mycrm/db"', "create-pool-import"],
      ['import pg from "pg"', "pg-import"],
      ['client.query("RESET ROLE")', "reset-role"],
      ['client.query("SET LOCAL ROLE mycrm_app")', "set-role"],
      ["client.query(\"select set_config('app.workspace_id', $1, false)\")", "set-app-setting"],
    ];
    for (const [text, rule] of flagged) expect(scanSource(text, f)).toContainEqual({ rule, file: f });
    expect(scanSource('import type pg from "pg"', f)).toEqual([]);
    expect(scanSource('client.query("select 1")', f)).toEqual([]);
  });
});
