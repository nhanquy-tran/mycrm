import { describe, expect, it } from "vitest";
import { enabled, useImportDb, type Preview } from "./import-kit.test";

describe.skipIf(!enabled)("import matching (database)", () => {
  const kit = useImportDb();

  it("IMP-15 contacts, companies and deals match on their keys", async () => {
    const { ws, member } = await kit.newWorkspace();
    const ana = await kit.contact(ws, "Ana", "Ana@Acme.com");
    const acme = await kit.company(ws, "Acme", "acme.com");
    const renewalAtAcme = await kit.deal(ws, "Renewal", acme);
    const renewalAlone = await kit.deal(ws, "Renewal", null);
    const pilot = await kit.deal(ws, "Pilot", acme);
    const before = await kit.recordDigest(ws);

    const run = async (object: string, csv: string): Promise<Preview> => {
      const res = await kit.post(member.cookie, { object, csv, template: "hubspot" });
      expect(res.status).toBe(201);
      return (await res.json()) as Preview;
    };

    const contacts = await run("contacts", ["First Name,Email", "Ana, ana@acme.com ", "Bob,bob@acme.com", "Cy,"].join("\n"));
    expect(contacts.preview.update.map((u) => [u.row, u.record_id])).toEqual([[1, ana]]);
    expect(contacts.preview.create.map((c) => c.row)).toEqual([2, 3]);

    const companies = await run("companies", ["Name,Company Domain Name", "Acme Two,ACME.com", "Zed,zed.io", "No Domain,"].join("\n"));
    expect(companies.preview.update.map((u) => [u.row, u.record_id])).toEqual([[1, acme]]);
    expect(companies.preview.create.map((c) => c.row)).toEqual([2, 3]);

    const deals = await run(
      "deals",
      ["Deal Name,Associated Company", "Renewal,acme", "Renewal,", "Renewal,Unknown Co", "Pilot,Acme"].join("\n"),
    );
    expect(deals.preview.update.map((u) => [u.row, u.record_id])).toEqual([
      [1, renewalAtAcme],
      [2, renewalAlone],
      [4, pilot],
    ]);
    expect(deals.preview.create.map((c) => c.row)).toEqual([3]);
    expect(deals.counts).toEqual({ rows: 4, create: 1, update: 3, error: 0 });

    expect(await kit.recordDigest(ws)).toEqual(before);
  });
});
