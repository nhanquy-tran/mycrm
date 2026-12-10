import { describe, expect, it } from "vitest";
import { batchStatus, failingWhen } from "./apply-kit.test";
import { enabled, useImportDb } from "./import-kit.test";
import { appliedBatch, undoPath } from "./undo-kit.test";

describe.skipIf(!enabled)("import undo routes (database)", () => {
  const kit = useImportDb();
  const undo = (cookie: string | null, id: string, pool = kit.pool()) => kit.request(cookie, "POST", undoPath(id), undefined, pool);
  const three = (tag: string) => [1, 2, 3].map((n) => ({ action: "create" as const, data: { first_name: `${tag}${n}`, email: `${tag}${n}@x.test` } }));

  it("IMP-44 no session, viewer, member, refused admission, admin", async () => {
    const { ws, member, viewer, admin } = await kit.newWorkspace();
    const batch = await appliedBatch(kit, ws, member.user, member, "contacts", three("Role"));

    expect((await undo(null, batch)).status).toBe(401);
    const asViewer = await undo(viewer.cookie, batch);
    expect(asViewer.status).toBe(403);
    expect(await asViewer.json()).toEqual({ error: "forbidden" });
    const asMember = await undo(member.cookie, batch);
    expect(asMember.status).toBe(403);
    expect(await asMember.json()).toEqual({ error: "forbidden" });
    expect(await batchStatus(kit, batch)).toBe("committed");

    await kit.seed("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'internal_write', 'off')", [ws]);
    const refused = await undo(admin.cookie, batch);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "not_admitted" });
    expect(await batchStatus(kit, batch)).toBe("committed");
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(3);

    await kit.seed("delete from autonomy_settings where workspace_id = $1 and action_class = 'internal_write'", [ws]);
    const ok = await undo(admin.cookie, batch);
    expect(ok.status).toBe(200);
    expect(await batchStatus(kit, batch)).toBe("undone");
  });

  it("IMP-45 non-uuid, foreign batch and a failing write", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const batch = await appliedBatch(kit, a.ws, a.member.user, a.member, "contacts", three("Fail"));

    const foreign = await undo(b.admin.cookie, batch);
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual({ error: "not_found" });
    expect(await batchStatus(kit, batch)).toBe("committed");

    // a non-uuid id never reaches the import tables
    const seen: string[] = [];
    const spy = failingWhen(kit.pool(), (text) => {
      seen.push(text);
      return false;
    });
    const bad = await undo(a.admin.cookie, "not-a-uuid", spy);
    expect(bad.status).toBe(404);
    expect(await bad.json()).toEqual({ error: "not_found" });
    expect(seen.filter((t) => /import_(batches|rows)/i.test(t))).toEqual([]);

    // the write that stores the outcomes fails after the contacts were deleted: everything rolls back
    const failing = await undo(a.admin.cookie, batch, kit.failingPool(/update\s+(public\.)?import_rows/i));
    expect(failing.status).toBe(503);
    const text = await failing.text();
    expect(JSON.parse(text)).toEqual({ error: "unavailable" });
    expect(text).not.toContain("ana@acme.com");
    expect(await batchStatus(kit, batch)).toBe("committed");
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [a.ws])).toBe(3);
    expect(await kit.count("select 1 from import_rows where batch_id = $1 and undo_outcome is not null", [batch])).toBe(0);
    expect(await kit.count("select 1 from audit_events where workspace_id = $1 and table_name = 'import_undo'", [a.ws])).toBe(0);

    // and the batch can still be undone afterwards
    expect((await undo(a.admin.cookie, batch)).status).toBe(200);
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [a.ws])).toBe(0);
  });
});
