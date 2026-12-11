import { describe, expect, it } from "vitest";
import { pgEntityResolver } from "./index";
import { enabled, useDatabase } from "./entity.kit.test";

describe.skipIf(!enabled)("entity resolution concurrency", () => {
  const kit = useDatabase();
  const call = (workspaceId: string, address: string, signature: string | null = null) =>
    pgEntityResolver(kit.pool()).resolveParticipant({ workspaceId, address, displayName: null, signature });

  it("ENT-03 two concurrent resolves of a new address leave one contact", async () => {
    const ws = await kit.newWorkspace();
    const [a, b] = await Promise.all([call(ws, "new@acme.com"), call(ws, "new@acme.com")]);
    expect(a.contactId).toBe(b.contactId);
    expect(await kit.count("contacts", ws)).toBe(1);
    expect(await kit.count("entity_identities", ws, "kind = 'email'")).toBe(1);
  });

  it("ENT-11 a taken fallback name is reused and concurrent signature names leave one company", async () => {
    const ws = await kit.newWorkspace();
    const pool = kit.pool();
    await pool.query("insert into companies (workspace_id, name) values ($1, 'Acme'), ($1, 'acme.com')", [ws]);
    const kim = await call(ws, "kim@acme.com");
    const existing = (await pool.query("select id, domain from companies where workspace_id = $1 and name = 'acme.com'", [ws])).rows[0];
    expect(kim.companyId).toBe(existing.id);
    expect(existing.domain).toBe("acme.com");
    expect(await kit.count("entity_identities", ws, "kind = 'domain' and value = 'acme.com'")).toBe(1);
    const sig = "Zed Corp";
    const [zed, zoe] = await Promise.all([call(ws, "zed@gmail.com", `Zed\n${sig}`), call(ws, "zoe@yahoo.com", `Zoe\n${sig}`)]);
    expect(await kit.count("companies", ws, "name = 'Zed Corp'")).toBe(1);
    expect(zed.companyId).not.toBeNull();
    expect(zed.companyId).toBe(zoe.companyId);
  });
});
