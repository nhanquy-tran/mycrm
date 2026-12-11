import { describe, expect, it } from "vitest";
import { pgEntityResolver } from "./index";
import { enabled, useDatabase } from "./entity.kit.test";

describe.skipIf(!enabled)("entity resolution colleagues", () => {
  const kit = useDatabase();
  const call = (workspaceId: string, address: string, displayName: string | null = null) =>
    pgEntityResolver(kit.pool()).resolveParticipant({ workspaceId, address, displayName, signature: null });
  const rows = async (sql: string, params: unknown[]) => (await kit.pool().query(sql, params)).rows as Record<string, unknown>[];

  it("ENT-22 two colleagues with the same display name stay two contacts", async () => {
    const ws = await kit.newWorkspace();
    const company = (
      await rows("insert into companies (workspace_id, name, domain) values ($1, 'Acme', 'acme.com') returning id", [ws])
    )[0]?.id;
    const member = (
      await rows(
        "insert into contacts (workspace_id, first_name, last_name, email, company_id) values ($1, 'Sam', 'Lee', 'sam@acme.com', $2) returning id",
        [ws, company],
      )
    )[0]?.id;
    const resolved = await call(ws, "sam.lee@acme.com", "Sam Lee");
    expect(resolved.contactId).not.toBe(member);
    expect(await kit.count("contacts", ws)).toBe(2);
    const contacts = await rows("select company_id from contacts where workspace_id = $1", [ws]);
    expect(contacts.map((c) => c.company_id)).toEqual([company, company]);
  });

  it("ENT-23 a hand-made contact with no email is not reused for a colleague address", async () => {
    const ws = await kit.newWorkspace();
    const company = (
      await rows("insert into companies (workspace_id, name, domain) values ($1, 'Acme', 'acme.com') returning id", [ws])
    )[0]?.id;
    const ana = (
      await rows("insert into contacts (workspace_id, first_name, email, company_id) values ($1, 'Ana', null, $2) returning id", [ws, company])
    )[0]?.id;
    const resolved = await call(ws, "ana@acme.com", "Ana");
    expect(resolved.contactId).not.toBe(ana);
    expect(await kit.count("contacts", ws)).toBe(2);
    expect(await kit.count("contacts", ws, "email = 'ana@acme.com'")).toBe(1);
    const original = await rows("select email from contacts where id = $1", [ana]);
    expect(original[0]?.email).toBeNull();
  });

  it("ENT-24 two concurrent colleague resolves leave two contacts and one company", async () => {
    const ws = await kit.newWorkspace();
    const [a, b] = await Promise.all([call(ws, "a@fresh.com"), call(ws, "b@fresh.com")]);
    expect(a.contactId).not.toBe(b.contactId);
    expect(await kit.count("contacts", ws)).toBe(2);
    expect(await kit.count("companies", ws, "domain = 'fresh.com'")).toBe(1);
    expect(a.companyId).not.toBeNull();
    expect(a.companyId).toBe(b.companyId);
    expect(await kit.count("contacts", ws, `company_id = '${a.companyId}'`)).toBe(2);
  });
});
