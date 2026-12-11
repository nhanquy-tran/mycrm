import { randomUUID } from "node:crypto";
import { databaseEnabled, useDatabase } from "@mycrm/db/testing";
import { describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { admit, lowerStoredLevels } from "./index";

describe.skipIf(!databaseEnabled)("decisions plan cap (database)", () => {
  const { pool, trackWorkspace } = useDatabase();

  const newWorkspace = async (plan: string) => {
    const ws = randomUUID();
    trackWorkspace(ws);
    await pool.query("insert into workspaces (id, name, plan) values ($1, 'Plan cap', $2)", [ws, plan]);
    await pool.query(
      "insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'merge', 'do_silently'), ($1, 'stage_move', 'suggest')",
      [ws],
    );
    return ws;
  };

  const levels = async (ws: string) =>
    Object.fromEntries(
      (
        await pool.query<{ action_class: string; level: string }>(
          "select action_class, level from autonomy_settings where workspace_id = $1",
          [ws],
        )
      ).rows.map((r) => [r.action_class, r.level]),
    );

  it("PLN-18 a downgrade never leaves more autonomy on", async () => {
    const ws = await newWorkspace("pro");
    const agent = { kind: "agent" as const, id: randomUUID() };
    const run = () =>
      withWorkspace(pool, ws, (client) => admit(client, { workspaceId: ws, actor: agent, actionClass: "merge" }));

    expect(await run()).toMatchObject({ decision: "run", level: "do_silently", notify: false });
    await pool.query("update workspaces set plan = 'free' where id = $1", [ws]);
    expect(await run()).toMatchObject({ decision: "run", level: "do_and_tell", notify: true });
  });

  it("PLN-19 only the downgraded workspace's rows are lowered", async () => {
    const a = await newWorkspace("free");
    const b = await newWorkspace("free");
    const client = await pool.connect();
    try {
      expect(await lowerStoredLevels(client, a, "free")).toBe(1);
      expect(await levels(a)).toEqual({ merge: "do_and_tell", stage_move: "suggest" });

      expect(await lowerStoredLevels(client, a, "pro")).toBe(0);
      expect(await levels(a)).toEqual({ merge: "do_and_tell", stage_move: "suggest" });
      expect(await levels(b)).toEqual({ merge: "do_silently", stage_move: "suggest" });
    } finally {
      client.release();
    }
  });
});
