import { describe, expect, it } from "vitest";
import { purgeExpiredBatches } from "./purge";
import { applyPath, batchStatus, failingWhen, rowStates, seedBatch, type ApplyAnswer } from "./apply.kit.test";
import { enabled, useImportDb } from "./import.kit.test";

describe.skipIf(!enabled)("import apply (database)", () => {
  const kit = useImportDb();
  const apply = (cookie: string, id: string, pool = kit.pool()) => kit.request(cookie, "POST", applyPath(id), undefined, pool);
  const phoneOf = async (id: string) => (await kit.pool().query<{ phone: string | null }>("select phone from contacts where id = $1", [id])).rows[0]?.phone;
  const insertContact = async (ws: string, first: string, extra: { phone?: string; title?: string } = {}) =>
    String(
      (await kit.seed("insert into contacts (workspace_id, first_name, phone, title) values ($1, $2, $3, $4) returning id", [ws, first, extra.phone ?? null, extra.title ?? null]))[0]?.id,
    );

  it("IMP-26 a previewed contacts batch is applied", async () => {
    const { ws, member } = await kit.newWorkspace();
    const existing = await insertContact(ws, "Ola");
    const batch = await seedBatch(kit, ws, member.user, "contacts", [
      { action: "create", data: { first_name: "Neo", email: "neo@matrix.test" } },
      { action: "update", matched: existing, data: { phone: "5550100" } },
      { action: "error", code: "invalid_email" },
    ]);

    const res = await apply(member.cookie, batch);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: batch, status: "committed", counts: { applied: 2, skipped: 0, failed: 0 } });
    expect(await batchStatus(kit, batch)).toBe("committed");
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and email = 'neo@matrix.test' and first_name = 'Neo'", [ws])).toBe(1);
    expect(await phoneOf(existing)).toBe("5550100");
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(2);
    const rows = await rowStates(kit, batch);
    expect(rows.map((r) => r.applied_at !== null)).toEqual([true, true, false]);
  });

  it("IMP-27 an edited title is kept and an unedited phone is imported", async () => {
    const { ws, member } = await kit.newWorkspace();
    const contact = await insertContact(ws, "Old", { title: "Boss" });
    await kit.seed("update contacts set last_name = 'Keep' where id = $1", [contact]);
    const batch = await seedBatch(kit, ws, member.user, "contacts", [
      { action: "update", matched: contact, data: { title: "Imported title", first_name: "Imported", last_name: "Imported", phone: "777" } },
    ]);
    // a person edits last name after the preview and before the apply, and title and first name earlier
    for (const field of ["title", "firstName", "lastName"]) {
      await kit.seed("insert into person_edits (workspace_id, record_table, record_id, field, value, edited_by) values ($1, 'contacts', $2, $3, 'x', $4)", [ws, contact, field, member.user]);
    }
    const editsBefore = await kit.count("select 1 from person_edits where workspace_id = $1", [ws]);
    const valuesBefore = await kit.count("select 1 from field_values where workspace_id = $1", [ws]);

    const res = await apply(member.cookie, batch);
    expect(res.status).toBe(200);
    expect(((await res.json()) as ApplyAnswer).counts).toEqual({ applied: 1, skipped: 0, failed: 0 });
    const row = (await kit.pool().query("select first_name, last_name, title, phone from contacts where id = $1", [contact])).rows[0];
    expect(row).toEqual({ first_name: "Old", last_name: "Keep", title: "Boss", phone: "777" });
    const [state] = await rowStates(kit, batch);
    expect(state?.written_fields).toEqual({ phone: "777" });
    expect(state?.applied_at).not.toBeNull();
    expect(await kit.count("select 1 from person_edits where workspace_id = $1", [ws])).toBe(editsBefore);
    expect(await kit.count("select 1 from field_values where workspace_id = $1", [ws])).toBe(valuesBefore);
  });

  it("IMP-28 created ids and previous values are stored per row", async () => {
    const { ws, member } = await kit.newWorkspace();
    const existing = await insertContact(ws, "Pat", { phone: "111" });
    const batch = await seedBatch(kit, ws, member.user, "contacts", [
      { action: "create", data: { first_name: "Created", email: "created@x.test" } },
      { action: "update", matched: existing, data: { phone: "222" } },
    ]);
    expect((await apply(member.cookie, batch)).status).toBe(200);

    const newId = String((await kit.pool().query("select id from contacts where workspace_id = $1 and email = 'created@x.test'", [ws])).rows[0]?.id);
    const [created, updated] = await rowStates(kit, batch);
    expect(created?.result_record_id).toBe(newId);
    expect(created?.previous_values).toBeNull();
    expect(created?.applied_at).not.toBeNull();
    expect(updated?.result_record_id).toBe(existing);
    expect(updated?.previous_values).toEqual({ phone: "111" });
    expect(updated?.written_fields).toEqual({ phone: "222" });
    expect(updated?.applied_at).not.toBeNull();
    expect(await kit.count("select 1 from import_rows where batch_id = $1 and workspace_id = $2", [batch, ws])).toBe(2);
  });

  it("IMP-29 a failing second chunk leaves the first chunk applied", async () => {
    const { ws, member } = await kit.newWorkspace();
    const batch = await seedBatch(kit, ws, member.user, "contacts", []);
    await kit.seed(
      `insert into import_rows (workspace_id, batch_id, row_number, action, data)
       select $1, $2, n, 'create', jsonb_build_object('first_name', case when n <= 500 then 'Early' else 'Late' end || n) from generate_series(1, 1000) as n`,
      [ws, batch],
    );
    await kit.seed("update import_batches set row_count = 1000, create_count = 1000 where id = $1", [batch]);

    // every write of a Late row fails; the follow-up marking write does not mention a contact insert
    const failing = failingWhen(kit.pool(), (text, params) => /insert\s+into\s+(public\.)?contacts/i.test(text) && params.includes("Late"));
    const res = await apply(member.cookie, batch, failing);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: batch, status: "partial", counts: { applied: 500, skipped: 0, failed: 500 } });
    expect(await batchStatus(kit, batch)).toBe("partial");

    const rows = await rowStates(kit, batch);
    const first = rows.filter((r) => r.row_number <= 500);
    const second = rows.filter((r) => r.row_number > 500);
    expect(first.every((r) => r.applied_at !== null && r.result_record_id !== null && r.apply_error === null)).toBe(true);
    expect(second.every((r) => r.applied_at === null && r.result_record_id === null && r.apply_error === "write_failed")).toBe(true);
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and first_name like 'Early%'", [ws])).toBe(500);
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and first_name like 'Late%'", [ws])).toBe(0);
    expect(JSON.stringify(rows.map((r) => r.apply_error))).not.toContain("ana@acme.com");
  }, 60_000);

  it("IMP-30 one import_apply event for a batch of three rows", async () => {
    const { ws, member } = await kit.newWorkspace();
    const batch = await seedBatch(kit, ws, member.user, "contacts", [
      { action: "create", data: { first_name: "Zelda", email: "zelda@hyrule.test" } },
      { action: "create", data: { first_name: "Link", email: "link@hyrule.test" } },
      { action: "create", data: { first_name: "Ganon", email: "ganon@hyrule.test" } },
    ]);
    expect((await apply(member.cookie, batch)).status).toBe(200);

    const events = (await kit.pool().query("select * from audit_events where workspace_id = $1 and table_name = 'import_apply'", [ws])).rows;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ row_id: batch, operation: "update", actor_kind: "person" });
    const text = JSON.stringify(events[0]);
    for (const secret of ["Zelda", "Link", "Ganon", "hyrule.test"]) expect(text).not.toContain(secret);
  });

  it("IMP-31 two concurrent applies create each record once", async () => {
    await kit.withSweepLock(async () => {
      const { ws, member } = await kit.newWorkspace();
      const rows = Array.from({ length: 10 }, (_, i) => ({ action: "create" as const, data: { first_name: `Once${i}`, email: `once${i}@x.test` } }));
      const batch = await seedBatch(kit, ws, member.user, "contacts", rows);

      const [one, two] = await Promise.all([apply(member.cookie, batch), apply(member.cookie, batch)]);
      expect([one.status, two.status].sort()).toEqual([200, 409]);
      const loser = one.status === 409 ? one : two;
      expect(await loser.json()).toEqual({ error: "not_applicable" });
      const third = await apply(member.cookie, batch);
      expect(third.status).toBe(409);
      expect(await third.json()).toEqual({ error: "not_applicable" });
      expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(10);
      // the claim moved the expiry to about 30 days ahead
      expect(await kit.count("select 1 from import_batches where id = $1 and expires_at between now() + interval '29 days' and now() + interval '31 days'", [batch])).toBe(1);

      const expired = await kit.batch(ws, member.user, -1, 2);
      const gone = await apply(member.cookie, expired);
      expect(gone.status).toBe(404);
      expect(await gone.json()).toEqual({ error: "expired" });
      expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(10);

      // a batch that is applying is not purged
      const applying = await kit.batch(ws, member.user, 60 * 24 * 30, 2);
      await kit.seed("update import_batches set status = 'applying', applied_at = now() where id = $1", [applying]);
      await purgeExpiredBatches(kit.pool());
      expect(await kit.count("select 1 from import_batches where id = $1 and expires_at > now() + interval '29 days'", [applying])).toBe(1);
      expect(await kit.count("select 1 from import_rows where batch_id = $1", [applying])).toBe(2);
    });
  }, 30_000);

  it("IMP-34 deals get their company and stage, a deleted match is marked", async () => {
    const { ws, member } = await kit.newWorkspace();
    await kit.seed("delete from pipeline_stages where workspace_id = $1", [ws]);
    const lead = String((await kit.seed("insert into pipeline_stages (workspace_id, name, position) values ($1, 'Lead', 0) returning id", [ws]))[0]?.id);
    const won = String((await kit.seed("insert into pipeline_stages (workspace_id, name, position) values ($1, 'Won', 1) returning id", [ws]))[0]?.id);
    const gone = await kit.deal(ws, "Doomed", null);
    const batch = await seedBatch(kit, ws, member.user, "deals", [
      { action: "create", data: { name: "Deal One", company_name: "Acme", stage_name: "Won" } },
      { action: "create", data: { name: "Deal Two", company_name: "acme", stage_name: "Unknown stage" } },
      { action: "update", matched: gone, data: { name: "Renamed" } },
    ]);
    await kit.seed("delete from deals where id = $1", [gone]);

    const res = await apply(member.cookie, batch);
    expect(res.status).toBe(200);
    expect(((await res.json()) as ApplyAnswer).status).toBe("partial");
    expect(await batchStatus(kit, batch)).toBe("partial");
    expect(await kit.count("select 1 from companies where workspace_id = $1 and lower(name) = 'acme'", [ws])).toBe(1);
    const deals = (await kit.pool().query<{ name: string; stage_id: string | null; company_id: string | null }>("select name, stage_id, company_id from deals where workspace_id = $1 order by name", [ws])).rows;
    expect(deals.map((d) => [d.name, d.stage_id])).toEqual([["Deal One", won], ["Deal Two", lead]]);
    expect(deals[0]?.company_id).not.toBeNull();
    expect(deals[0]?.company_id).toBe(deals[1]?.company_id);
    expect((await rowStates(kit, batch))[2]).toMatchObject({ apply_error: "record_missing", applied_at: null });

    // a contact email taken after the preview marks that row only
    const other = await kit.newWorkspace();
    const contacts = await seedBatch(kit, other.ws, other.member.user, "contacts", [
      { action: "create", data: { first_name: "A", email: "a@taken.test" } },
      { action: "create", data: { first_name: "B", email: "b@taken.test" } },
      { action: "create", data: { first_name: "C", email: "c@taken.test" } },
    ]);
    await kit.contact(other.ws, "Squatter", "b@taken.test");
    const second = await apply(other.member.cookie, contacts);
    expect(second.status).toBe(200);
    expect(((await second.json()) as ApplyAnswer).status).toBe("partial");
    const states = await rowStates(kit, contacts);
    expect(states.map((r) => [r.apply_error, r.applied_at !== null])).toEqual([[null, true], ["email_taken", false], [null, true]]);
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and email = 'b@taken.test'", [other.ws])).toBe(1);
    expect(await batchStatus(kit, contacts)).toBe("partial");
  });

  it("IMP-36 the purge keeps an applied batch and deletes a stale preview", async () => {
    await kit.withSweepLock(async () => {
      const { ws, member } = await kit.newWorkspace();
      const applied = await kit.batch(ws, member.user, 60 * 24 * 29, 3);
      await kit.seed("update import_batches set status = 'committed', applied_at = now() - interval '1 day' where id = $1", [applied]);
      const stale = await kit.batch(ws, member.user, -1, 3);

      await purgeExpiredBatches(kit.pool());
      expect(await kit.count("select 1 from import_batches where id = $1", [applied])).toBe(1);
      expect(await kit.count("select 1 from import_rows where batch_id = $1", [applied])).toBe(3);
      expect(await kit.count("select 1 from import_batches where id = $1 and expires_at between now() + interval '28 days' and now() + interval '30 days'", [applied])).toBe(1);
      expect(await kit.count("select 1 from import_batches where id = $1", [stale])).toBe(0);
      expect(await kit.count("select 1 from import_rows where batch_id = $1", [stale])).toBe(0);
    });
  }, 30_000);
});
