import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { runReleaseTick } from "./release";

const fakePool = (query: (sql: string) => Promise<unknown>) =>
  ({ connect: async () => ({ query, release: () => undefined }) }) as unknown as pg.Pool;

const poolListing = (ids: string[]) =>
  fakePool(async () => ({ rows: ids.map((id) => ({ list_held_workspaces: id })), rowCount: ids.length }));

const failingPool = () =>
  fakePool(async (sql) => {
    if (sql.includes("list_held_workspaces")) throw new Error("db down");
    return { rows: [], rowCount: 0 };
  });

describe("runReleaseTick (unit)", () => {
  it("CAP-63 a throwing item and a failing workspace do not stop the rest", async () => {
    const a = "aaaaaaaa-0000-4000-8000-000000000000";
    const b = "bbbbbbbb-0000-4000-8000-000000000000";
    const c = "cccccccc-0000-4000-8000-000000000000";
    const ids: Record<string, string[]> = { [a]: ["a1", "a2"], [c]: ["c1"] };
    const processed: string[] = [];
    const store = {
      listHeldSourceIds: async (ws: string) => {
        if (ws === b) throw new Error("list failed");
        return ids[ws] ?? [];
      },
      processHeldItem: async (ws: string, sourceId: string) => {
        processed.push(`${ws}:${sourceId}`);
        if (sourceId === "a1") throw new Error("boom");
      },
    };
    const report = vi.fn();

    await expect(runReleaseTick({ pool: poolListing([a, b, c]), store, report })).resolves.toBeUndefined();

    expect(processed).toEqual([`${a}:a1`, `${a}:a2`, `${c}:c1`]);
    expect(report).toHaveBeenCalledTimes(2);
  });

  it("CAP-65 a database failure on the list changes nothing", async () => {
    const processHeldItem = vi.fn(async () => undefined);
    const listHeldSourceIds = vi.fn(async () => ["x"]);
    const report = vi.fn();

    await expect(
      runReleaseTick({ pool: failingPool(), store: { processHeldItem, listHeldSourceIds }, report }),
    ).resolves.toBeUndefined();

    expect(processHeldItem).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("CAP-69 a reported error has no mail text", async () => {
    const ws = "11111111-1111-4111-8111-111111111111";
    const store = {
      listHeldSourceIds: async () => ["src-69"],
      processHeldItem: async () => {
        throw Object.assign(new Error("failed on Secret subject from secret@x.test: Secret snippet"), { code: "XX000" });
      },
    };
    const reports: string[] = [];

    await runReleaseTick({ pool: poolListing([ws]), store, report: (m) => reports.push(m) });

    expect(reports).toHaveLength(1);
    const text = reports.join("\n");
    expect(text).toContain(ws);
    expect(text).toContain("src-69");
    for (const secret of ["secret@x.test", "Secret subject", "Secret snippet"]) expect(text).not.toContain(secret);
  });
});
