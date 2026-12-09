import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { withWorkspace } from "./context";

const A = "11111111-1111-4111-8111-111111111111";

function fakePool(rollbackFails: boolean) {
  const sql: string[] = [];
  const release = vi.fn();
  const client = {
    query: vi.fn(async (text: string) => {
      sql.push(text.trim().toLowerCase());
      if (rollbackFails && text.trim().toLowerCase() === "rollback") throw new Error("rollback failed");
      return { rows: [], rowCount: 0 };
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

describe("workspace context", () => {
  it("WSP-08 rejects a workspace id that is not a uuid without querying", async () => {
    const { pool, connect } = fakePool(false);
    await expect(withWorkspace(pool, "not-a-uuid", async () => 1)).rejects.toThrow(/uuid/i);
    expect(connect).not.toHaveBeenCalled();
  });

  it("WSP-09 an error inside the context rolls back and releases the connection", async () => {
    const { pool, release, sql } = fakePool(true);
    await expect(
      withWorkspace(pool, A, async () => {
        throw new Error("callback failed");
      }),
    ).rejects.toThrow("callback failed");
    expect(sql).toContain("rollback");
    expect(sql).not.toContain("commit");
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("WSP-03 no API module queries the pool outside the context helpers", () => {
    const apiSrc = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const hits = sourceFiles(apiSrc)
      .filter((f) => /pool\.(query|connect)\(/.test(readFileSync(f, "utf8")))
      .map((f) => relative(apiSrc, f).split("\\").join("/"));
    expect(hits).toEqual(["capabilities/workspaces/context.ts"]);
  });
});
