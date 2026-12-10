import { describe, expect, it } from "vitest";
import { InvalidAddressError, pgEntityResolver } from "./index";
import { enabled, useDatabase } from "./entity.kit.test";

describe.skipIf(!enabled)("entity resolution (database)", () => {
  const kit = useDatabase();
  const resolver = () => pgEntityResolver(kit.pool());
  const input = (workspaceId: string, address: string, displayName: string | null = null, signature: string | null = null) => ({
    workspaceId,
    address,
    displayName,
    signature,
  });
  const rows = async (sql: string, params: unknown[]) => (await kit.pool().query(sql, params)).rows as Record<string, unknown>[];

  it("ENT-02 two new colleagues become two named contacts at one company", async () => {
    const ws = await kit.newWorkspace();
    const ana = await resolver().resolveParticipant(input(ws, "ana@acme.com", "Ana Lopez"));
    const bob = await resolver().resolveParticipant(input(ws, "bob@acme.com", null));
    expect(ana.contactId).not.toBe(bob.contactId);
    const contacts = await rows("select id, first_name, last_name, email, company_id from contacts where workspace_id = $1 order by email", [ws]);
    expect(contacts).toHaveLength(2);
    expect(contacts[0]).toMatchObject({ first_name: "Ana", last_name: "Lopez", email: "ana@acme.com" });
    expect(contacts[1]).toMatchObject({ first_name: "bob", last_name: null, email: "bob@acme.com" });
    const companies = await rows("select id, name, domain from companies where workspace_id = $1", [ws]);
    expect(companies).toHaveLength(1);
    expect(companies[0]).toMatchObject({ name: "Acme", domain: "acme.com" });
    expect(contacts.map((c) => c.company_id)).toEqual([companies[0]?.id, companies[0]?.id]);
    expect(ana.companyId).toBe(companies[0]?.id);
    expect(await kit.count("entity_identities", ws, "kind = 'email'")).toBe(2);
    expect(await kit.count("entity_identities", ws, "kind = 'domain' and value = 'acme.com'")).toBe(1);
    const audit = await rows(
      "select table_name, actor_kind from audit_events where workspace_id = $1 and operation = 'insert' and table_name in ('contacts','companies','entity_identities')",
      [ws],
    );
    expect(audit.length).toBeGreaterThanOrEqual(5);
    expect(audit.every((a) => a.actor_kind === "system")).toBe(true);
  });

  it("ENT-03 a repeated or differently-cased address returns the same contact", async () => {
    const ws = await kit.newWorkspace();
    const first = await resolver().resolveParticipant(input(ws, "ana@acme.com", "Ana Lopez"));
    const again = await resolver().resolveParticipant(input(ws, " Ana@Acme.com ", "Ana Lopez"));
    expect(again.contactId).toBe(first.contactId);
    expect(await kit.count("contacts", ws)).toBe(1);
  });

  it("ENT-04 a hand-made contact and company are reused", async () => {
    const ws = await kit.newWorkspace();
    const pool = kit.pool();
    const contactId = String((await pool.query("insert into contacts (workspace_id, first_name, email) values ($1, 'Ana', 'Ana@Acme.com') returning id", [ws])).rows[0].id);
    const companyId = String((await pool.query("insert into companies (workspace_id, name, domain) values ($1, 'Acme Widgets', 'acme.com') returning id", [ws])).rows[0].id);
    const r = await resolver().resolveParticipant(input(ws, "ana@acme.com", "Ana Lopez"));
    expect(r).toMatchObject({ contactId, companyId });
    const c = (await rows("select first_name, company_id from contacts where id = $1", [contactId]))[0];
    expect(c).toMatchObject({ first_name: "Ana", company_id: companyId });
    expect(await kit.count("entity_identities", ws, "kind = 'email' and value = 'ana@acme.com'")).toBe(1);
    expect(await kit.count("entity_identities", ws, "kind = 'domain' and value = 'acme.com'")).toBe(1);
    expect(await kit.count("contacts", ws)).toBe(1);
    expect(await kit.count("companies", ws)).toBe(1);
  });

  it("ENT-05 a free-mail address creates no company and a taken name falls back to the domain", async () => {
    const ws = await kit.newWorkspace();
    const pool = kit.pool();
    const acme = String((await pool.query("insert into companies (workspace_id, name) values ($1, 'Acme') returning id", [ws])).rows[0].id);
    const zoe = await resolver().resolveParticipant(input(ws, "zoe@gmail.com", "Zoe Ray"));
    const kim = await resolver().resolveParticipant(input(ws, "kim@acme.com", "Kim Ode"));
    const zed = await resolver().resolveParticipant(input(ws, "zed@gmail.com", "Zed Roe", "Zed Roe\nCTO\nZed Corp"));
    expect(zoe.companyId).toBeNull();
    expect(await kit.count("entity_identities", ws, "value = 'gmail.com'")).toBe(0);
    const zedCo = (await rows("select name, domain from companies where id = $1", [zed.companyId]))[0];
    expect(zedCo).toMatchObject({ name: "Zed Corp", domain: null });
    expect(await kit.count("entity_identities", ws, "kind = 'domain'")).toBe(1); // only acme.com (Kim); none for gmail.com or Zed Corp
    expect(kim.companyId).not.toBe(acme);
    const kimCo = (await rows("select name, domain from companies where id = $1", [kim.companyId]))[0];
    expect(kimCo).toMatchObject({ name: "acme.com", domain: "acme.com" });
  });

  it("ENT-07 an existing contact keeps its edited values", async () => {
    const ws = await kit.newWorkspace();
    const pool = kit.pool();
    const id = String(
      (await pool.query("insert into contacts (workspace_id, first_name, email, title) values ($1, 'Anna', 'ana@acme.com', 'CEO') returning id", [ws])).rows[0].id,
    );
    const r = await resolver().resolveParticipant(input(ws, "ana@acme.com", "Ana Lopez", "Ana Lopez\nHead of Sales\nAcme Widgets Ltd"));
    expect(r.contactId).toBe(id);
    const c = (await rows("select first_name, title, company_id from contacts where id = $1", [id]))[0];
    expect(c).toMatchObject({ first_name: "Anna", title: "CEO", company_id: r.companyId });
    const co = (await rows("select name from companies where id = $1", [r.companyId]))[0];
    expect(co?.name).toBe("Acme");
  });

  it("ENT-08 malformed addresses are rejected and write nothing", async () => {
    const ws = await kit.newWorkspace();
    const long = `${"a".repeat(246)}@acme.com`;
    expect(long).toHaveLength(255);
    const auditBefore = await kit.count("audit_events", ws);
    for (const address of ["nope", "a@b@c.com", "@acme.com", "ana@", long]) {
      await expect(resolver().resolveParticipant(input(ws, address))).rejects.toBeInstanceOf(InvalidAddressError);
    }
    for (const table of ["contacts", "companies", "entity_identities"]) expect(await kit.count(table, ws)).toBe(0);
    expect(await kit.count("audit_events", ws)).toBe(auditBefore);
  });
});
