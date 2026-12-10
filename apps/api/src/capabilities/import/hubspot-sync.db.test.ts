import { describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { runHubspotSyncTick } from "./index";
import { connect, holdSweepLockPerTest, hsId, item, linkCount, linkOf, linkRecord, lockTimeoutWhen, newStub, stateOf, syncDeps, T0, TYPES } from "./hubspot-kit.test";
import { enabled, sqlState, useImportDb } from "./import-kit.test";

const TABLES = ["hubspot_sync_state", "hubspot_links"];

describe.skipIf(!enabled)("hubspot sync (database)", () => {
  const kit = useImportDb();
  holdSweepLockPerTest(kit);
  const sweep = <T>(run: () => Promise<T>) => run();

  it("IMP-67 migration creates both tables with narrow grants", async () => {
    const pool = kit.pool();
    const flags = await pool.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      "select relname, relrowsecurity, relforcerowsecurity from pg_class where relname = any($1) and relkind = 'r'",
      [TABLES],
    );
    expect(flags.rows).toHaveLength(2);
    for (const r of flags.rows) expect([r.relname, r.relrowsecurity, r.relforcerowsecurity]).toEqual([r.relname, true, true]);

    for (const table of TABLES) {
      const cmds = (await pool.query<{ cmd: string }>("select cmd from pg_policies where tablename = $1", [table])).rows.map((r) => r.cmd);
      for (const cmd of ["SELECT", "INSERT", "UPDATE"]) expect(cmds).toContain(cmd);
    }

    const canUpdate = async (table: string, column: string) =>
      (await pool.query<{ ok: boolean }>("select has_column_privilege('mycrm_app', $1, $2, 'UPDATE') as ok", [table, column])).rows[0]?.ok;
    for (const table of TABLES) expect(await canUpdate(table, "workspace_id")).toBe(false);
    expect(await canUpdate("hubspot_links", "hubspot_id")).toBe(false);
    expect(await canUpdate("hubspot_links", "archived_at")).toBe(true);
    expect(await canUpdate("hubspot_links", "record_deleted_at")).toBe(true);
    expect(await canUpdate("hubspot_sync_state", "cursor_id")).toBe(true);
    expect(await canUpdate("hubspot_sync_state", "cursor_modified")).toBe(true);

    const { ws } = await kit.newWorkspace();
    await linkRecord(kit, ws, "contacts", hsId(67), "11111111-1111-4111-8111-111111111111");
    const dup = await linkRecord(kit, ws, "contacts", hsId(67), "22222222-2222-4222-8222-222222222222").then(
      () => undefined,
      (e: unknown) => sqlState(e),
    );
    expect(dup).toBe("23505");
    await kit.seed("insert into hubspot_sync_state (workspace_id, object_type) values ($1, 'contacts')", [ws]);
    const dupState = await kit.seed("insert into hubspot_sync_state (workspace_id, object_type) values ($1, 'contacts')", [ws]).then(
      () => undefined,
      (e: unknown) => sqlState(e),
    );
    expect(dupState).toBe("23505");
  });

  it("IMP-71 an archived contact is marked and kept", async () => {
    const { ws, admin } = await kit.newWorkspace();
    const kept = await kit.contact(ws, "Archived", "archived@x.test");
    const erased = await kit.contact(ws, "Erased", "erased@x.test");
    await linkRecord(kit, ws, "contacts", hsId(1), kept);
    await linkRecord(kit, ws, "contacts", hsId(2), erased);
    await kit.seed("delete from contacts where id = $1", [erased]);

    const stub = newStub();
    stub.archived.contacts.push(item(hsId(1), T0, { firstname: "Archived" }));
    stub.items.contacts.push(item(hsId(2), T0 + 1, { firstname: "Erased", email: "erased@x.test" }));
    await connect(kit, ws, admin.user, "tok-71");
    const { deps } = syncDeps(kit.pool(), { "tok-71": stub });

    await sweep(() => runHubspotSyncTick(deps));
    const marked = await linkOf(kit, ws, "contacts", hsId(1));
    expect(marked?.archived_at).toBeInstanceOf(Date);
    expect(await kit.count("select 1 from contacts where id = $1", [kept])).toBe(1);
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and email = 'erased@x.test'", [ws])).toBe(0);
    expect((await linkOf(kit, ws, "contacts", hsId(2)))?.record_deleted_at).toBeInstanceOf(Date);
    expect((await stateOf(kit, ws, "contacts"))?.skipped).toBe(1);

    await sweep(() => runHubspotSyncTick(deps));
    expect((await linkOf(kit, ws, "contacts", hsId(1)))?.archived_at?.getTime()).toBe(marked?.archived_at?.getTime());
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and email = 'erased@x.test'", [ws])).toBe(0);

    // HubSpot restores the first contact: it changes again and is no longer archived
    stub.archived.contacts.length = 0;
    stub.items.contacts.push(item(hsId(1), T0 + 60_000, { firstname: "Archived", title: "Back" }));
    await sweep(() => runHubspotSyncTick(deps));
    expect((await linkOf(kit, ws, "contacts", hsId(1)))?.archived_at).toBeNull();
    expect(await kit.count("select 1 from contacts where id = $1", [kept])).toBe(1);
  }, 60_000);

  it("IMP-72 a database failure rolls the page back and a bad record is skipped", async () => {
    const { ws, admin } = await kit.newWorkspace();
    const stub = newStub();
    // page one: 100 contacts, the second has no first name, last name or email; 99 are valid
    for (let i = 1; i <= 100; i++) {
      const props = i === 2 ? {} : { firstname: `Pg1n${i}`, email: `pg1n${i}@hs.test` };
      stub.items.contacts.push(item(hsId(i), T0 + i, props));
    }
    // page two: five valid contacts, one of which fails to write
    for (let i = 101; i <= 105; i++) {
      stub.items.contacts.push(item(hsId(i), T0 + i, { firstname: i === 103 ? "Boom" : `Pg2n${i}`, email: `pg2n${i}@hs.test` }));
    }
    stub.items.deals.push(item(hsId(500), T0, { dealname: "A", amount: "-5" }));
    await connect(kit, ws, admin.user, "tok-72");
    const armed = { on: true };
    const flaky = lockTimeoutWhen(kit.pool(), armed, (text, params) => /insert\s+into\s+(public\.)?contacts/i.test(text) && params.includes("Boom"));
    const { deps: failing } = syncDeps(flaky, { "tok-72": stub });

    await sweep(() => runHubspotSyncTick(failing));
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and first_name like 'Pg1n%'", [ws])).toBe(99);
    const deal = (await kit.pool().query("select name, amount from deals where workspace_id = $1", [ws])).rows;
    expect(deal).toEqual([{ name: "A", amount: null }]);
    const afterFail = await stateOf(kit, ws, "contacts");
    expect(afterFail?.skipped).toBe(1);
    expect(afterFail?.cursor_id).toBe(hsId(100));
    expect(afterFail?.last_error).not.toBeNull();
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and (first_name like 'Pg2n%' or first_name = 'Boom')", [ws])).toBe(0);
    expect(await linkCount(kit, ws, "contacts")).toBe(99);

    armed.on = false;
    await sweep(() => runHubspotSyncTick(failing));
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and first_name like 'Pg2n%'", [ws])).toBe(4);
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and first_name = 'Boom'", [ws])).toBe(1);
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(104);
    const done = await stateOf(kit, ws, "contacts");
    expect(done?.cursor_id).toBe(hsId(105));
    expect(done?.skipped).toBe(1);
    expect(done?.last_error ?? null).toBeNull();
  }, 120_000);

  it("IMP-75 another workspace sees and changes nothing", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const stub = newStub();
    stub.items.contacts.push(item(hsId(1), T0, { firstname: "Alpha", email: "alpha@hs.test" }));
    await connect(kit, a.ws, a.admin.user, "tok-75");
    const { deps } = syncDeps(kit.pool(), { "tok-75": stub });
    await sweep(() => runHubspotSyncTick(deps));
    expect(await linkCount(kit, a.ws, "contacts")).toBe(1);
    const stateBefore = await kit.count("select 1 from hubspot_sync_state where workspace_id = $1", [a.ws]);
    expect(stateBefore).toBeGreaterThan(0);

    const asB = await withWorkspace(kit.pool(), b.ws, async (c) => {
      const links = await c.query("select * from hubspot_links");
      const states = await c.query("select * from hubspot_sync_state");
      const upLink = await c.query("update hubspot_links set archived_at = now()");
      const upState = await c.query("update hubspot_sync_state set skipped = 99, cursor_id = 'x'");
      return { links: links.rowCount, states: states.rowCount, upLink: upLink.rowCount, upState: upState.rowCount };
    });
    expect(asB).toEqual({ links: 0, states: 0, upLink: 0, upState: 0 });

    const forged = await withWorkspace(kit.pool(), b.ws, (c) =>
      c.query("insert into hubspot_links (workspace_id, object_type, hubspot_id, record_id) values ($1, 'contacts', $2, gen_random_uuid())", [a.ws, hsId(9)]),
    ).then(
      () => undefined,
      (e: unknown) => sqlState(e),
    );
    expect(forged).toBe("42501");

    const unset = await withAppRole(kit.pool(), async (c) => ({
      links: (await c.query("select * from hubspot_links")).rowCount,
      states: (await c.query("select * from hubspot_sync_state")).rowCount,
    }));
    expect(unset).toEqual({ links: 0, states: 0 });

    expect((await linkOf(kit, a.ws, "contacts", hsId(1)))?.archived_at).toBeNull();
    expect(await kit.count("select 1 from hubspot_sync_state where workspace_id = $1 and skipped = 99", [a.ws])).toBe(0);
    expect(await kit.count("select 1 from hubspot_links where workspace_id = $1", [b.ws])).toBe(0);
  }, 60_000);

  it("IMP-76 a page of equal timestamps advances and a replay is idempotent", async () => {
    const { ws, admin } = await kit.newWorkspace();
    const stub = newStub();
    // 150 contacts share one modified time: only the id can move the cursor past page one
    for (let i = 1; i <= 150; i++) stub.items.contacts.push(item(hsId(i), T0, { firstname: `Eq${i}`, email: `eq${i}@hs.test` }));
    // the tick is interrupted after page one: the second contacts search fails
    stub.override = (req) => (req.path.endsWith("/contacts/search") && stub.requests.filter((r) => r.path.endsWith("/contacts/search")).length === 2 ? new Response("down", { status: 503 }) : undefined);
    await connect(kit, ws, admin.user, "tok-76");
    const { deps } = syncDeps(kit.pool(), { "tok-76": stub });

    await sweep(() => runHubspotSyncTick(deps));
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(100);
    expect((await stateOf(kit, ws, "contacts"))?.cursor_id).toBe(hsId(100));

    stub.override = undefined;
    for (let i = 0; i < 5 && (await kit.count("select 1 from contacts where workspace_id = $1", [ws])) < 150; i++) await sweep(() => runHubspotSyncTick(deps));
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(150);
    expect(await linkCount(kit, ws, "contacts")).toBe(150);
    expect((await stateOf(kit, ws, "contacts"))?.cursor_id).toBe(hsId(150));

    // replay from the beginning
    const digest = async () =>
      (
        await kit.pool().query<{ d: string }>(
          `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as d from (
             select id, first_name, email, updated_at::text from contacts where workspace_id = $1) t`,
          [ws],
        )
      ).rows[0]?.d;
    const before = await digest();
    await kit.seed("update hubspot_sync_state set cursor_modified = null, cursor_id = null, caught_up = false where workspace_id = $1", [ws]);
    await sweep(() => runHubspotSyncTick(deps));
    expect(await digest()).toBe(before);
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(150);
    expect(await linkCount(kit, ws, "contacts")).toBe(150);

    // two ticks at once on 100 new contacts
    for (let i = 151; i <= 250; i++) stub.items.contacts.push(item(hsId(i), T0 + 1000, { firstname: `Eq${i}`, email: `eq${i}@hs.test` }));
    await sweep(() => Promise.all([runHubspotSyncTick(deps), runHubspotSyncTick(deps)]));
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(250);
    expect(await linkCount(kit, ws, "contacts")).toBe(250);
    expect(await kit.count("select 1 from contacts c where c.workspace_id = $1 and not exists (select 1 from hubspot_links l where l.record_id = c.id)", [ws])).toBe(0);
    expect(await kit.count("select distinct record_id from hubspot_links where workspace_id = $1", [ws])).toBe(250);
    expect((await stateOf(kit, ws, "contacts"))?.cursor_id).toBe(hsId(250));
  }, 120_000);

  it("IMP-78 a failing workspace does not stop the others", async () => {
    const healthy = await kit.newWorkspace();
    const failing = await kit.newWorkspace();
    const broken = await kit.newWorkspace();
    await connect(kit, healthy.ws, healthy.admin.user, "tok-78-ok");
    await connect(kit, failing.ws, failing.admin.user, "tok-78-503");
    await connect(kit, broken.ws, broken.admin.user, "tok-78-err", "error");

    const ok = newStub();
    ok.items.contacts.push(item(hsId(1), T0, { firstname: "Fine", email: "fine@hs.test" }), item(hsId(2), T0 + 1, { firstname: "Fine2", email: "fine2@hs.test" }));
    const down = newStub();
    down.items.contacts.push(item(hsId(3), T0, { firstname: "Lost", email: "lost@hs.test" }));
    down.override = () => new Response("unavailable", { status: 503 });
    const never = newStub();
    const { deps } = syncDeps(kit.pool(), { "tok-78-ok": ok, "tok-78-503": down, "tok-78-err": never });

    await sweep(async () => {
      // as the app role with no workspace set
      const listed = await withAppRole(kit.pool(), (c) => c.query<{ list_hubspot_sync_workspaces: string }>("select * from public.list_hubspot_sync_workspaces()"));
      const ids = listed.rows.map((r) => String(Object.values(r)[0]));
      expect(ids).toContain(healthy.ws);
      expect(ids).toContain(failing.ws);
      expect(ids).not.toContain(broken.ws);
      expect(JSON.stringify(listed.rows)).not.toMatch(/v1\./);

      await runHubspotSyncTick(deps);
    });

    expect(await kit.count("select 1 from contacts where workspace_id = $1", [healthy.ws])).toBe(2);
    expect((await stateOf(kit, healthy.ws, "contacts"))?.last_error ?? null).toBeNull();
    expect((await stateOf(kit, healthy.ws, "contacts"))?.cursor_id).toBe(hsId(2));
    expect((await stateOf(kit, failing.ws, "contacts"))?.last_error).toBe("hubspot_unavailable");
    expect((await stateOf(kit, failing.ws, "contacts"))?.cursor_id ?? null).toBeNull();
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [failing.ws])).toBe(0);
    expect(never.requests.length).toBe(0);
    for (const type of TYPES) expect(await stateOf(kit, broken.ws, type)).toBeUndefined();
  }, 60_000);
});
