import { randomUUID } from "node:crypto";
import { databaseEnabled, useDatabase } from "@mycrm/db/testing";
import { describe, expect, it } from "vitest";
import { listMeetings } from "./index";

describe.skipIf(!databaseEnabled)("meetings read (database)", () => {
  const { pool, newWorkspace } = useDatabase({ workspaceName: "Meetings" });

  const seedEvent = (ws: string, attendees: string[], opts: { status?: "confirmed" | "cancelled"; summary?: string } = {}) =>
    pool.query(
      `insert into capture_calendar_events (workspace_id, account_email, source_id, status, summary, starts_at, ends_at, attendees)
       values ($1, 'me@x.test', $2, $3, $4, $5, $6, $7)`,
      [
        ws,
        randomUUID(),
        opts.status ?? "confirmed",
        opts.summary ?? "Sync",
        opts.status === "cancelled" ? null : "2026-12-10T09:00:00Z",
        opts.status === "cancelled" ? null : "2026-12-10T10:00:00Z",
        attendees,
      ],
    );

  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      return (await c.query(sql, params)).rows as Record<string, unknown>[];
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  it("REC-74 another workspace's events are invisible", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    await seedEvent(b, ["ann@acme.test"], { summary: "B only" });
    await seedEvent(a, ["ann@acme.test"], { summary: "A own" });

    const forA = await listMeetings(pool, a, { addresses: ["ann@acme.test"], domains: [] }, null, 10);
    expect(forA.map((e) => (e.kind === "meeting" ? e.summary : null))).toEqual(["A own"]);

    const onlyB = await newWorkspace();
    const none = await listMeetings(pool, onlyB, { addresses: ["ann@acme.test"], domains: ["acme.test"] }, null, 10);
    expect(none).toEqual([]);

    const unset = await asApp(null, "select 1 from capture_calendar_events");
    expect(unset).toHaveLength(0);
  }, 30_000);
});
