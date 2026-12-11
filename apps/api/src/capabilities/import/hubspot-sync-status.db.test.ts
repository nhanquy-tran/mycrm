import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { withAppRole } from "../workspaces";
import { enabled, useImportDb } from "./import.kit.test";

type Entry = { objectType: string; linked: number; skipped: number; lastSyncedAt: string | null; lastError: string | null; updatedAt: string | null };

describe.skipIf(!enabled)("hubspot sync status route (database)", () => {
  const kit = useImportDb();
  const status = (cookie: string | null, pool = kit.pool()) => kit.request(cookie, "GET", "/import/hubspot-sync", undefined, pool);
  const link = (ws: string, type: string, hubspotId: string, flags: { archived?: boolean; deleted?: boolean } = {}) =>
    kit.seed(
      `insert into hubspot_links (workspace_id, object_type, hubspot_id, record_id, archived_at, record_deleted_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [ws, type, hubspotId, randomUUID(), flags.archived ? new Date() : null, flags.deleted ? new Date() : null],
    );

  it("IMP-79 status with state, with none, and archived links", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    await link(a.ws, "contacts", "c1");
    await link(a.ws, "contacts", "c2");
    await link(a.ws, "contacts", "c3", { archived: true });
    await link(a.ws, "companies", "k1", { deleted: true });
    const [row] = await kit.seed<{ updated_at: Date; last_synced_at: Date }>(
      `insert into hubspot_sync_state (workspace_id, object_type, skipped, last_error, last_synced_at, updated_at)
       values ($1, 'contacts', 2, 'hubspot_unavailable', '2026-06-01T10:00:00Z', '2026-06-02T11:00:00Z') returning updated_at, last_synced_at`,
      [a.ws],
    );

    const resA = await status(a.admin.cookie);
    expect(resA.status).toBe(200);
    expect(resA.headers.get("cache-control")).toBe("no-store");
    const bodyA = (await resA.json()) as Entry[];
    const listA = bodyA;
    expect(listA.map((e) => e.objectType)).toEqual(["contacts", "companies", "deals"]);
    // contacts: 3 links minus 1 archived = 2; companies: the only link is marked deleted = 0
    expect(listA[0]).toEqual({
      objectType: "contacts",
      linked: 2,
      skipped: 2,
      lastSyncedAt: row?.last_synced_at.toISOString(),
      lastError: "hubspot_unavailable",
      updatedAt: row?.updated_at.toISOString(),
    });
    expect(listA[1]).toEqual({ objectType: "companies", linked: 0, skipped: 0, lastSyncedAt: null, lastError: null, updatedAt: null });
    expect(listA[2]).toEqual({ objectType: "deals", linked: 0, skipped: 0, lastSyncedAt: null, lastError: null, updatedAt: null });
    expect(JSON.stringify(bodyA)).not.toMatch(/c1|k1|hubspot_id|record_id/);

    const resB = await status(b.admin.cookie);
    expect(resB.status).toBe(200);
    const listB = (await resB.json()) as Entry[];
    expect(listB).toEqual(
      ["contacts", "companies", "deals"].map((objectType) => ({ objectType, linked: 0, skipped: 0, lastSyncedAt: null, lastError: null, updatedAt: null })),
    );
  });

  it("IMP-80 roles, failure and isolation", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    await link(a.ws, "deals", "d1");
    await kit.seed("insert into hubspot_sync_state (workspace_id, object_type, skipped, last_error) values ($1, 'deals', 5, 'db_failed')", [a.ws]);

    expect((await status(a.member.cookie)).status).toBe(403);
    expect((await status(a.viewer.cookie)).status).toBe(403);
    expect((await status(null)).status).toBe(401);

    const resB = await status(b.admin.cookie);
    expect(resB.status).toBe(200);
    const text = await resB.text();
    expect(text).not.toContain("db_failed");
    const listB = JSON.parse(text) as Entry[];
    expect(listB).toHaveLength(3);
    expect(listB.every((e) => e.linked === 0 && e.skipped === 0 && e.lastError === null)).toBe(true);

    const failing = await status(a.admin.cookie, kit.failingPool(/hubspot_sync_state|hubspot_links/i));
    expect(failing.status).toBe(503);
    expect(await failing.json()).toEqual({ error: "unavailable" });

    const seen = await withAppRole(kit.pool(), async (c) => ({
      state: (await c.query("select 1 from hubspot_sync_state")).rowCount,
      links: (await c.query("select 1 from hubspot_links")).rowCount,
    }));
    expect(seen).toEqual({ state: 0, links: 0 });
  });
});
