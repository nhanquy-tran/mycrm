import { describe, expect, it, vi } from "vitest";
import { runHubspotSyncTick } from "./index";
import { connect, holdSweepLockPerTest, hsId, item, json, linkCount, linkOf, linkRecord, newStub, searches, stateOf, syncDeps, T0, TYPES } from "./hubspot-kit.test";
import { enabled, useImportDb } from "./import-kit.test";

describe.skipIf(!enabled)("hubspot sync (stub HubSpot, real database)", () => {
  const kit = useImportDb();
  holdSweepLockPerTest(kit);
  const sweep = <T>(run: () => Promise<T>) => run();

  it("IMP-68 changed contacts are created and linked, bounded by pages", async () => {
    const { ws, admin } = await kit.newWorkspace();
    const stub = newStub();
    // 650 contacts, 50 ms apart: all inside one minute (650 * 50 ms = 32.5 s)
    for (let i = 1; i <= 650; i++) stub.items.contacts.push(item(hsId(i), T0 + i * 50, { firstname: `C${i}`, email: `c${i}@hs.test` }));
    await connect(kit, ws, admin.user, "tok-68");
    const { deps } = syncDeps(kit.pool(), { "tok-68": stub });

    await sweep(() => runHubspotSyncTick(deps));
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(500);
    expect(await linkCount(kit, ws, "contacts")).toBe(500);
    expect(searches(stub, "contacts").length).toBeLessThanOrEqual(5);
    const first = await stateOf(kit, ws, "contacts");
    expect(first?.cursor_id).toBe(hsId(500));
    expect(first?.cursor_modified?.getTime()).toBe(T0 + 500 * 50);

    await sweep(() => runHubspotSyncTick(deps));
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(650);
    expect(await linkCount(kit, ws, "contacts")).toBe(650);
    expect(await kit.count("select distinct email from contacts where workspace_id = $1", [ws])).toBe(650);
    expect(await kit.count("select distinct hubspot_id from hubspot_links where workspace_id = $1 and object_type = 'contacts'", [ws])).toBe(650);
    expect((await stateOf(kit, ws, "contacts"))?.cursor_id).toBe(hsId(650));

    const before = await kit.recordDigest(ws);
    await sweep(() => runHubspotSyncTick(deps));
    expect(await kit.recordDigest(ws)).toEqual(before);
    expect(await linkCount(kit, ws, "contacts")).toBe(650);
    expect((await stateOf(kit, ws, "contacts"))?.cursor_id).toBe(hsId(650));
  }, 120_000);

  it("IMP-69 every request is a read", async () => {
    const { ws, admin } = await kit.newWorkspace();
    const stub = newStub();
    stub.items.contacts.push(item(hsId(1), T0, { firstname: "Read", email: "read@hs.test" }));
    stub.items.companies.push(item(hsId(2), T0, { name: "ReadCo", domain: "readco.test" }));
    stub.items.deals.push(item(hsId(3), T0, { dealname: "ReadDeal", amount: "10" }));
    stub.archived.contacts.push(item(hsId(4), T0, { firstname: "Gone" }));
    await connect(kit, ws, admin.user, "tok-69");
    const { deps } = syncDeps(kit.pool(), { "tok-69": stub });

    await sweep(() => runHubspotSyncTick(deps));
    expect(stub.requests.length).toBeGreaterThan(0);
    for (const r of stub.requests) {
      expect(["POST", "GET"]).toContain(r.method);
      if (r.method === "POST") expect(r.path.endsWith("/search")).toBe(true);
      expect(r.path.startsWith("/crm/v3/objects/")).toBe(true);
    }
    expect(stub.requests.some((r) => r.method === "GET" && r.query.get("archived") === "true")).toBe(true);
    for (const type of TYPES) expect(searches(stub, type).length).toBeGreaterThan(0);
  }, 60_000);

  it("IMP-70 a person-edited phone survives sync", async () => {
    const { ws, admin } = await kit.newWorkspace();
    const contact = await kit.contact(ws, "Pat", "pat@x.test");
    await kit.seed("update contacts set phone = '111' where id = $1", [contact]);
    await kit.seed("insert into person_edits (workspace_id, record_table, record_id, field, value, edited_by) values ($1, 'contacts', $2, 'phone', '111', $3)", [ws, contact, admin.user]);
    await linkRecord(kit, ws, "contacts", hsId(70), contact);
    const stub = newStub();
    stub.items.contacts.push(item(hsId(70), T0, { firstname: "Pat", email: "", phone: "999", jobtitle: "CTO" }));
    await connect(kit, ws, admin.user, "tok-70");
    const { deps } = syncDeps(kit.pool(), { "tok-70": stub });
    const editsBefore = await kit.count("select 1 from person_edits where workspace_id = $1", [ws]);

    await sweep(() => runHubspotSyncTick(deps));
    const row = (await kit.pool().query("select phone, title, email from contacts where id = $1", [contact])).rows[0];
    expect(row).toEqual({ phone: "111", title: "CTO", email: "pat@x.test" });
    expect(await kit.count("select 1 from person_edits where workspace_id = $1", [ws])).toBe(editsBefore);
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(1);
  }, 60_000);

  it("IMP-73 429 then success, and persistent 429", async () => {
    const limited = await kit.newWorkspace();
    const once = newStub();
    for (let i = 1; i <= 3; i++) once.items.contacts.push(item(hsId(i), T0 + i, { firstname: `Rate${i}`, email: `rate${i}@hs.test` }));
    once.override = (req) =>
      req.path.endsWith("/contacts/search") && searches(once, "contacts").length === 1 ? json(429, { message: "slow down" }, { "retry-after": "1" }) : undefined;
    await connect(kit, limited.ws, limited.admin.user, "tok-73a");

    const stuck = await kit.newWorkspace();
    const always = newStub();
    always.items.contacts.push(item(hsId(9), T0, { firstname: "Never", email: "never@hs.test" }));
    always.override = () => json(429, { message: "slow down" }, { "retry-after": "1" });
    await connect(kit, stuck.ws, stuck.admin.user, "tok-73b");

    const { deps, sleeps } = syncDeps(kit.pool(), { "tok-73a": once, "tok-73b": always });
    await sweep(() => runHubspotSyncTick(deps));

    expect(await kit.count("select 1 from contacts where workspace_id = $1", [limited.ws])).toBe(3);
    expect((await stateOf(kit, limited.ws, "contacts"))?.cursor_id).toBe(hsId(3));
    expect(searches(once, "contacts").length).toBeGreaterThanOrEqual(2);

    expect(searches(always, "contacts").length).toBe(3);
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [stuck.ws])).toBe(0);
    expect((await stateOf(kit, stuck.ws, "contacts"))?.cursor_id ?? null).toBeNull();
    const status = await kit.pool().query<{ status: string }>("select status from hubspot_connections where workspace_id = $1", [stuck.ws]);
    expect(status.rows[0]?.status).toBe("active");
    // a Retry-After of 1 second is waited as 1 (seconds) or 1000 (milliseconds), never more than 10 s
    expect(sleeps.length).toBeGreaterThanOrEqual(1);
    for (const s of sleeps) expect([1, 1000]).toContain(s);
  }, 60_000);

  it("IMP-74 401 pauses and the next tick skips the workspace", async () => {
    const revoked = await kit.newWorkspace();
    const secret = "pat-na1-SECRET-74-revoked";
    const denied = newStub();
    denied.items.contacts.push(item(hsId(1), T0, { firstname: "Nope", email: "nope@hs.test" }));
    denied.override = () => json(401, { message: "invalid token" });
    await connect(kit, revoked.ws, revoked.admin.user, secret);

    const orphan = await kit.newWorkspace();
    const orphanSecret = "pat-na1-SECRET-74-orphan";
    const idle = newStub();
    idle.items.contacts.push(item(hsId(2), T0, { firstname: "Idle", email: "idle@hs.test" }));
    await connect(kit, orphan.ws, null, orphanSecret);

    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const { deps, logs } = syncDeps(kit.pool(), { [secret]: denied, [orphanSecret]: idle });
    let thrown = "";
    try {
      await sweep(() => runHubspotSyncTick(deps));
      const afterFirst = denied.requests.length;
      expect(afterFirst).toBeGreaterThan(0);
      const status = await kit.pool().query<{ status: string }>("select status from hubspot_connections where workspace_id = $1", [revoked.ws]);
      expect(status.rows[0]?.status).toBe("error");

      await sweep(() => runHubspotSyncTick(deps));
      expect(denied.requests.length).toBe(afterFirst);
    } catch (err) {
      thrown = String(err);
      throw err;
    } finally {
      const printed = spies.flatMap((s) => s.mock.calls.map((c) => JSON.stringify(c)));
      spies.forEach((s) => s.mockRestore());
      for (const line of [...logs, ...printed, thrown]) {
        expect(line).not.toContain(secret);
        expect(line).not.toContain(orphanSecret);
      }
    }

    expect((await stateOf(kit, revoked.ws, "contacts"))?.cursor_id ?? null).toBeNull();
    expect(idle.requests.length).toBe(0);
    for (const type of TYPES) expect((await stateOf(kit, orphan.ws, type))?.last_error).toBe("owner_missing");
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [orphan.ws])).toBe(0);
  }, 60_000);

  it("IMP-77 sparse and matching records", async () => {
    const { ws, admin } = await kit.newWorkspace();
    const existing = await kit.contact(ws, "Mia", "match@x.test");
    const twin = await kit.contact(ws, "Twin", "twin@x.test");
    const stub = newStub();
    stub.items.contacts.push(
      item(hsId(1), T0 + 1, { email: "solo@x.test" }),
      item(hsId(2), T0 + 2, { email: "match@x.test", phone: "555" }),
      item(hsId(3), T0 + 3, { firstname: "Twin", email: "twin@x.test" }),
      item(hsId(4), T0 + 4, { firstname: "Twin", email: "twin@x.test" }),
    );
    stub.items.companies.push(item(hsId(5), T0 + 5, { name: "Nodomain Ltd", domain: null }));
    await connect(kit, ws, admin.user, "tok-77");
    const { deps } = syncDeps(kit.pool(), { "tok-77": stub });

    await sweep(() => runHubspotSyncTick(deps));
    const solo = (await kit.pool().query("select first_name, email from contacts where workspace_id = $1 and email = 'solo@x.test'", [ws])).rows;
    expect(solo).toEqual([{ first_name: "solo@x.test", email: "solo@x.test" }]);
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and email = 'match@x.test'", [ws])).toBe(1);
    expect((await linkOf(kit, ws, "contacts", hsId(2)))?.record_id).toBe(existing);
    expect((await kit.pool().query("select phone from contacts where id = $1", [existing])).rows[0]?.phone).toBe("555");

    const company = (await kit.pool().query("select name, domain from companies where workspace_id = $1", [ws])).rows;
    expect(company).toEqual([{ name: "Nodomain Ltd", domain: null }]);

    const first = await linkOf(kit, ws, "contacts", hsId(3));
    const second = await linkOf(kit, ws, "contacts", hsId(4));
    expect(first?.record_id).toBe(twin);
    expect(second?.record_id).toBeDefined();
    expect(second?.record_id).not.toBe(twin);
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and email = 'twin@x.test'", [ws])).toBe(2);
    expect((await stateOf(kit, ws, "contacts"))?.last_error ?? null).toBeNull();
  }, 60_000);
});
