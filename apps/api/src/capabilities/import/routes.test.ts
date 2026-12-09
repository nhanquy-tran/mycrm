import { describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { enabled, useImportDb, type Preview } from "./import-kit.test";

const OK_CSV = "First Name,Email\nAna,ana@acme.com";
const MIB = 1024 * 1024;

describe.skipIf(!enabled)("import routes (database)", () => {
  const kit = useImportDb();

  it("IMP-18 no session, viewer, member, admin and a refused admission", async () => {
    const { ws, member, viewer, admin } = await kit.newWorkspace();
    const body = { object: "contacts", csv: OK_CSV, template: "hubspot" };
    await kit.seed("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'internal_write', 'off')", [ws]);

    const anonymous = await kit.post(null, body);
    expect(anonymous.status).toBe(401);
    const asViewer = await kit.post(viewer.cookie, body);
    expect(asViewer.status).toBe(403);
    expect(await asViewer.json()).toEqual({ error: "forbidden" });

    const refused = await kit.post(member.cookie, body);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "not_admitted" });
    expect(await kit.batchCount(ws)).toBe(0);
    expect(await kit.rowCount(ws)).toBe(0);

    await kit.seed("delete from autonomy_settings where workspace_id = $1 and action_class = 'internal_write'", [ws]);
    expect((await kit.post(member.cookie, body)).status).toBe(201);
    expect((await kit.post(admin.cookie, body)).status).toBe(201);
    expect(await kit.batchCount(ws)).toBe(2);
  });

  it("IMP-19 each bad request gets its status and leaves no batch", async () => {
    const { ws, member } = await kit.newWorkspace();
    const rows20001 = "First Name\n" + "a\n".repeat(20_001);
    const over10Mib = "First Name\n" + "x".repeat(10 * MIB + 1);
    const cases: [string, unknown, number, string][] = [
      ["not json", "not json", 400, "invalid_request"],
      ["unknown object", { object: "orders", csv: "a" }, 400, "invalid_request"],
      ["csv not a string", { object: "contacts", csv: 5 }, 400, "invalid_request"],
      ["unknown override target", { object: "contacts", csv: "a,b\n1,2", overrides: { "0": "no_such_target" } }, 400, "invalid_mapping"],
      ["open quote", { object: "contacts", csv: 'First Name,Email\n"Ana,ana@acme.com', template: "hubspot" }, 400, "malformed_csv"],
      ["header only", { object: "contacts", csv: "First Name,Email\n", template: "hubspot" }, 400, "empty"],
      ["20,001 rows", { object: "contacts", csv: rows20001, template: "hubspot" }, 400, "too_many_rows"],
      ["over 10 MiB", { object: "contacts", csv: over10Mib, template: "hubspot" }, 413, "too_large"],
    ];
    for (const [label, body, status, code] of cases) {
      const res = await kit.post(member.cookie, body);
      expect(res.status, label).toBe(status);
      expect(await res.json(), label).toEqual({ error: code });
    }
    const badId = await kit.get(member.cookie, "not-a-uuid");
    expect(badId.status).toBe(404);
    expect(await badId.json()).toEqual({ error: "not_found" });
    expect(await kit.batchCount(ws)).toBe(0);
    expect(await kit.rowCount(ws)).toBe(0);
  }, 30_000);

  it("IMP-22 another workspace and an unset workspace see nothing", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const made = await kit.post(a.member.cookie, { object: "contacts", csv: OK_CSV, template: "hubspot" });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as Preview;
    expect((await kit.get(a.member.cookie, id)).status).toBe(200);

    const other = await kit.get(b.member.cookie, id);
    expect(other.status).toBe(404);
    expect(await other.json()).toEqual({ error: "not_found" });

    for (const table of ["import_batches", "import_rows"]) {
      const asB = await withWorkspace(kit.pool(), b.ws, (c) => c.query(`select 1 from ${table}`));
      expect(asB.rows, `${table} as B`).toHaveLength(0);
      const unset = await withAppRole(kit.pool(), (c) => c.query(`select 1 from ${table}`));
      expect(unset.rows, `${table} unset`).toHaveLength(0);
      const asA = await withWorkspace(kit.pool(), a.ws, (c) => c.query(`select 1 from ${table}`));
      expect(asA.rows.length, `${table} as A`).toBeGreaterThan(0);
    }
    const crossDelete = await withWorkspace(kit.pool(), b.ws, (c) => c.query("delete from import_batches where id = $1", [id]));
    expect(crossDelete.rowCount).toBe(0);
    expect(await kit.batchCount(a.ws)).toBe(1);
  });
});
