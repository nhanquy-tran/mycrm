import type pg from "pg";
import { describe, expect, it } from "vitest";
import { decideInSavepoint } from "./decide";

const ID = "00000000-0000-4000-8000-000000000001";
const WS = "00000000-0000-4000-8000-000000000002";

function fakeClient(opts: { admitFails?: boolean; lockFails?: boolean }) {
  const sql: string[] = [];
  const client = {
    query: async (text: string) => {
      sql.push(text.trim());
      if (/for update/.test(text)) {
        if (opts.lockFails) throw new Error("db down");
        return {
          rows: [
            {
              id: ID,
              workspace_id: WS,
              action_class: "internal_write",
              payload: {},
              status: "pending",
            },
          ],
        };
      }
      if (/current_setting\('app.workspace_id'/.test(text) && opts.admitFails)
        throw new Error("db down");
      return { rows: [] };
    },
  } as unknown as pg.PoolClient;
  return { client, sql };
}

describe("decideInSavepoint (batch unit)", () => {
  it("rolls back to and releases its savepoint after an unavailable refusal", async () => {
    const { client, sql } = fakeClient({ admitFails: true });
    const result = await decideInSavepoint(client, "u", ID, "approve");
    expect(result.outcome).toBe("unavailable");
    expect(sql[0]).toBe("savepoint decide_unit");
    expect(sql.slice(-2)).toEqual([
      "rollback to savepoint decide_unit",
      "release savepoint decide_unit",
    ]);
  });

  it("releases its savepoint without rolling back after a reject", async () => {
    const { client, sql } = fakeClient({});
    const result = await decideInSavepoint(client, "u", ID, "reject");
    expect(result.outcome).toBe("rejected");
    expect(sql).not.toContain("rollback to savepoint decide_unit");
    expect(sql[sql.length - 1]).toBe("release savepoint decide_unit");
  });

  it("lets a database error escape so the request answers 503", async () => {
    const { client } = fakeClient({ lockFails: true });
    await expect(decideInSavepoint(client, "u", ID, "approve")).rejects.toThrow(
      "db down",
    );
  });
});
