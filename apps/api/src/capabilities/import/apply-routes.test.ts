import { describe, expect, it } from "vitest";
import { applyPath, batchStatus, failingWhen, seedBatch } from "./apply-kit.test";
import { enabled, useImportDb } from "./import-kit.test";

describe.skipIf(!enabled)("import apply routes (database)", () => {
  const kit = useImportDb();

  it("IMP-32 no session, viewer, refused admission, member and admin", async () => {
    const { ws, member, viewer, admin } = await kit.newWorkspace();
    const first = await kit.batch(ws, member.user, 60, 2);
    const second = await kit.batch(ws, admin.user, 60, 2);
    const apply = (cookie: string | null, id: string) => kit.request(cookie, "POST", applyPath(id));

    expect((await apply(null, first)).status).toBe(401);
    const asViewer = await apply(viewer.cookie, first);
    expect(asViewer.status).toBe(403);
    expect(await asViewer.json()).toEqual({ error: "forbidden" });
    expect(await batchStatus(kit, first)).toBe("previewed");

    await kit.pool().query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'internal_write', 'off')", [ws]);
    const refused = await apply(member.cookie, first);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "not_admitted" });
    expect(await batchStatus(kit, first)).toBe("previewed");
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(0);

    await kit.pool().query("delete from autonomy_settings where workspace_id = $1 and action_class = 'internal_write'", [ws]);
    const asMember = await apply(member.cookie, first);
    expect(asMember.status).toBe(200);
    expect(await batchStatus(kit, first)).toBe("committed");
    const asAdmin = await apply(admin.cookie, second);
    expect(asAdmin.status).toBe(200);
    expect(await batchStatus(kit, second)).toBe("committed");
  });

  it("IMP-33 non-uuid, foreign batch and failing store", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const batch = await seedBatch(kit, a.ws, a.member.user, "contacts", [{ action: "create", data: { first_name: "Ana", email: "ana@acme.com" } }]);
    const apply = (cookie: string, id: string, pool = kit.pool()) => kit.request(cookie, "POST", applyPath(id), undefined, pool);

    const foreign = await apply(b.member.cookie, batch);
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual({ error: "not_found" });
    expect(await batchStatus(kit, batch)).toBe("previewed");

    // a non-uuid id never reaches the import tables
    const seen: string[] = [];
    const spy = failingWhen(kit.pool(), (text) => {
      seen.push(text);
      return false;
    });
    const bad = await apply(a.member.cookie, "not-a-uuid", spy);
    expect(bad.status).toBe(404);
    expect(await bad.json()).toEqual({ error: "not_found" });
    expect(seen.filter((t) => /import_(batches|rows)/i.test(t))).toEqual([]);

    // a failing claim answers 503 without leaking the error text, and changes nothing
    const failing = await apply(a.member.cookie, batch, kit.failingPool(/update\s+import_batches/i));
    expect(failing.status).toBe(503);
    const text = await failing.text();
    expect(JSON.parse(text)).toEqual({ error: "unavailable" });
    expect(text).not.toContain("ana@acme.com");
    expect(await batchStatus(kit, batch)).toBe("previewed");
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [a.ws])).toBe(0);
  });
});
