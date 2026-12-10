import { describe, expect, it } from "vitest";
import { pgEntityResolver } from "./index";
import { enabled, useDatabase } from "./entity.kit.test";

describe.skipIf(!enabled)("entity resolution isolation", () => {
  const kit = useDatabase();

  it("ENT-09 the same address in two workspaces yields two contacts and no workspace sees nothing", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const resolver = pgEntityResolver(kit.pool());
    const base = { address: "ana@acme.com", displayName: null, signature: null };
    const ra = await resolver.resolveParticipant({ ...base, workspaceId: a });
    const rb = await resolver.resolveParticipant({ ...base, workspaceId: b });
    expect(ra.contactId).not.toBe(rb.contactId);
    expect(ra.companyId).not.toBe(rb.companyId);

    const asApp = async (ws: string | null) => {
      const c = await kit.pool().connect();
      try {
        await c.query("begin");
        await c.query("set local role mycrm_app");
        if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
        const r = await c.query("select workspace_id, contact_id from entity_identities");
        await c.query("rollback");
        return r.rows as { workspace_id: string; contact_id: string | null }[];
      } finally {
        c.release();
      }
    };
    const seenByA = await asApp(a);
    expect(seenByA.length).toBe(2);
    expect(seenByA.every((r) => r.workspace_id === a)).toBe(true);
    expect(await asApp(null)).toHaveLength(0);
  });

  it("ENT-09 an identity cannot link to a contact in another workspace", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const rb = await pgEntityResolver(kit.pool()).resolveParticipant({ workspaceId: b, address: "ana@acme.com", displayName: null, signature: null });
    await expect(
      kit.pool().query("insert into entity_identities (workspace_id, kind, value, contact_id) values ($1, 'email', 'x@acme.com', $2)", [a, rb.contactId]),
    ).rejects.toThrow(/foreign key/i);
  });
});
