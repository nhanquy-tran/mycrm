import { afterEach, describe, expect, it, vi } from "vitest";
import { enabled, useImportDb, type Preview } from "./import.kit.test";

const HEADER = "First Name,Email";

describe.skipIf(!enabled)("import dry run (database)", () => {
  const kit = useImportDb();

  const logged = () => {
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "info")];
    return () => JSON.stringify(spies.flatMap((s) => s.mock.calls));
  };
  afterEach(() => vi.restoreAllMocks());

  it("IMP-14 a three-row contacts file is previewed and records are unchanged", async () => {
    const { ws, member } = await kit.newWorkspace();
    const existing = await kit.contact(ws, "Ana", "ana@acme.com");
    const before = await kit.recordDigest(ws);
    const csv = ["First Name,Last Name,Email", "Ana,Old,ana@acme.com", "New,Person,new@acme.com", ",NoFirst,nofirst@acme.com"].join("\n");

    const res = await kit.post(member.cookie, { object: "contacts", csv, template: "hubspot" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Preview;
    expect(body.status).toBe("previewed");
    expect(body.object).toBe("contacts");
    expect(body.counts).toEqual({ rows: 3, create: 1, update: 1, error: 1 });
    // 24 hours after creation: now + 24 h, allowing a minute of test time
    const ahead = new Date(body.expires_at).getTime() - Date.now();
    expect(Math.abs(ahead - 24 * 3600 * 1000)).toBeLessThan(60_000);
    expect(body.preview.update[0]?.record_id).toBe(existing);

    const batches = await kit.pool().query(
      "select status, row_count, create_count, update_count, error_count, created_by, expires_at - created_at = interval '24 hours' as day, mapping from import_batches where workspace_id = $1",
      [ws],
    );
    expect(batches.rows).toHaveLength(1);
    expect(batches.rows[0]).toMatchObject({ status: "previewed", row_count: 3, create_count: 1, update_count: 1, error_count: 1, created_by: member.user, day: true });
    expect(batches.rows[0].mapping).toBeTruthy();
    const rows = await kit.pool().query("select row_number, action from import_rows where workspace_id = $1 order by row_number", [ws]);
    expect(rows.rows).toEqual([
      { row_number: 1, action: "update" },
      { row_number: 2, action: "create" },
      { row_number: 3, action: "error" },
    ]);
    expect(await kit.recordDigest(ws)).toEqual(before);
  });

  it("IMP-16 a missing name and a repeated email become errors and the rest is kept", async () => {
    const { ws, member } = await kit.newWorkspace();
    const logs = logged();
    const csv = [HEADER, "Ana,ana@acme.com", "Ann,ANA@acme.com", ",x@acme.com", "Bob,bob@acme.com"].join("\n");

    const res = await kit.post(member.cookie, { object: "contacts", csv, template: "hubspot" });
    expect(res.status).toBe(201);
    const text = await res.text();
    const body = JSON.parse(text) as Preview;
    expect(body.counts).toEqual({ rows: 4, create: 2, update: 0, error: 2 });
    expect(body.preview.error).toEqual([
      { row: 2, code: "duplicate_in_file" },
      { row: 3, code: "missing_required" },
    ]);
    expect(JSON.stringify(body.preview.error)).not.toContain("ana@acme.com");

    const rows = await kit.pool().query("select row_number, action, error_code, data from import_rows where workspace_id = $1 order by row_number", [ws]);
    expect(rows.rows.map((r: { row_number: number; action: string; error_code: string | null }) => [r.row_number, r.action, r.error_code])).toEqual([
      [1, "create", null],
      [2, "error", "duplicate_in_file"],
      [3, "error", "missing_required"],
      [4, "create", null],
    ]);
    expect(rows.rows[1].data).toBeNull();
    expect(rows.rows[2].data).toBeNull();
    expect(rows.rows[0].data).not.toBeNull();
    expect(logs().toLowerCase()).not.toContain("ana@acme.com");
  });

  it("IMP-17 sixty creates show fifty rows and a count of sixty, and GET returns the same", async () => {
    const { ws, member } = await kit.newWorkspace();
    await kit.contact(ws, "Old1", "old1@acme.com");
    await kit.contact(ws, "Old2", "old2@acme.com");
    const lines = [HEADER];
    for (let i = 1; i <= 60; i++) lines.push(`P${i},n${i}@acme.com`);
    lines.push("X1,old1@acme.com", "X2,old2@acme.com", ",bad1@acme.com", ",bad2@acme.com", ",bad3@acme.com");

    const res = await kit.post(member.cookie, { object: "contacts", csv: lines.join("\n"), template: "hubspot" });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const posted = (await res.json()) as Preview;

    const read = await kit.get(member.cookie, posted.id);
    expect(read.status).toBe(200);
    expect(read.headers.get("cache-control")).toBe("no-store");
    const fetched = (await read.json()) as Preview;

    for (const body of [posted, fetched]) {
      expect(body.id).toBe(posted.id);
      expect(body.status).toBe("previewed");
      expect(body.counts).toEqual({ rows: 65, create: 60, update: 2, error: 3 });
      // rows 1 to 50 in order
      expect(body.preview.create.map((r) => r.row)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
      expect(body.preview.create[0]?.fields.email).toBe("n1@acme.com");
      expect(body.preview.update).toHaveLength(2);
      expect(body.preview.update.every((u) => typeof u.record_id === "string")).toBe(true);
      expect(body.preview.error).toHaveLength(3);
      for (const e of body.preview.error) expect(Object.keys(e).sort()).toEqual(["code", "row"]);
    }
  });

  // the purge sweep deletes expired batches of every workspace, so this test holds the shared lock
  it("IMP-20 an expired batch is not readable before the purge", async () => {
    await kit.withSweepLock(async () => {
      const { ws, member } = await kit.newWorkspace();
      const expired = await kit.batch(ws, member.user, -1, 3);
      const live = await kit.batch(ws, member.user, 1, 3);

      const gone = await kit.get(member.cookie, expired);
      expect(gone.status).toBe(404);
      expect(await gone.json()).toEqual({ error: "expired" });
      expect(await kit.count("select 1 from import_rows where batch_id = $1", [expired])).toBe(3);

      const ok = await kit.get(member.cookie, live);
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as Preview).counts.rows).toBe(3);
    });
  }, 60_000); // waits for the shared sweep lock while another file holds it

  it("IMP-23 a failing row insert leaves no batch", async () => {
    const { ws, member } = await kit.newWorkspace();
    const logs = logged();
    const csv = [HEADER, "Ana,ana@acme.com", "Bob,bob@acme.com", "Cy,cy@acme.com"].join("\n");

    const res = await kit.post(member.cookie, { object: "contacts", csv, template: "hubspot" }, kit.failingPool(/insert\s+into\s+import_rows/i));
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "unavailable" });
    expect(text).not.toContain("acme.com");
    expect(await kit.batchCount(ws)).toBe(0);
    expect(await kit.rowCount(ws)).toBe(0);
    expect(logs()).not.toContain("acme.com");
  });
});
