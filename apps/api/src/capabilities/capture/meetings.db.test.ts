import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listMeetings } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("meetings read (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Meetings')", [ws]);
    return ws;
  };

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

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });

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
