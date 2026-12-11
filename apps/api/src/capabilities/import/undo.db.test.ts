import { describe, expect, it } from "vitest";
import { seedBatch } from "./apply.kit.test";
import { enabled, useImportDb } from "./import.kit.test";
import { appliedBatch, contactIdByEmail, undoPath, undoRowStates, type UndoAnswer } from "./undo.kit.test";

describe.skipIf(!enabled)("import undo (database)", () => {
  const kit = useImportDb();
  const undo = (cookie: string, id: string) => kit.request(cookie, "POST", undoPath(id));
  const ids = async (sql: string, params: unknown[]) => (await kit.pool().query<{ id: string }>(sql, params)).rows.map((r) => r.id);
  const contactField = async (id: string, column: string) => (await kit.pool().query(`select ${column} as v from contacts where id = $1`, [id])).rows[0]?.v as string | null;
  const phoneAndTitleBatch = async (ws: string, user: string, by: Parameters<typeof appliedBatch>[3], contact: string) =>
    appliedBatch(kit, ws, user, by, "contacts", [{ action: "update", matched: contact, data: { phone: "222", title: "CEO" } }]);

  it("IMP-38 an applied batch is undone", async () => {
    const { ws, member, admin } = await kit.newWorkspace();
    const existing = String((await kit.seed("insert into contacts (workspace_id, first_name, phone) values ($1, 'Pat', '111') returning id", [ws]))[0]?.id);
    const batch = await appliedBatch(kit, ws, member.user, member, "contacts", [
      { action: "create", data: { first_name: "Neo", email: "neo@matrix.test" } },
      { action: "update", matched: existing, data: { phone: "222" } },
    ]);
    const created = await contactIdByEmail(kit, ws, "neo@matrix.test");
    expect(await contactField(existing, "phone")).toBe("222");
    const valuesBefore = await kit.count("select 1 from field_values where workspace_id = $1", [ws]);
    const editsBefore = await kit.count("select 1 from person_edits where workspace_id = $1", [ws]);

    const res = await undo(admin.cookie, batch);
    expect(res.status).toBe(200);
    const answer = (await res.json()) as UndoAnswer;
    expect(answer).toMatchObject({ id: batch, status: "undone", counts: { deleted: 1, restored: 1, kept: 0, missing: 0 }, kept: [] });
    expect(answer.undone).toEqual([
      { rowNumber: 1, recordId: created, outcome: "deleted" },
      { rowNumber: 2, recordId: existing, outcome: "restored" },
    ]);
    expect(await kit.count("select 1 from contacts where id = $1", [created])).toBe(0);
    expect(await contactField(existing, "phone")).toBe("111");
    const rows = await undoRowStates(kit, batch);
    expect(rows.map((r) => r.undo_outcome)).toEqual(["deleted", "restored"]);
    expect(rows.every((r) => r.previous_values === null && r.written_fields === null)).toBe(true);
    expect(await kit.count("select 1 from import_batches where id = $1 and status = 'undone' and undone_at is not null", [batch])).toBe(1);
    expect(await kit.count("select 1 from field_values where workspace_id = $1", [ws])).toBe(valuesBefore);
    expect(await kit.count("select 1 from person_edits where workspace_id = $1", [ws])).toBe(editsBefore);
  });

  it("IMP-39 edited and linked contacts stay", async () => {
    const { ws, member, admin } = await kit.newWorkspace();
    const names = ["edited", "noted", "dealt", "fact", "custom", "check", "transcript", "plain", "gone"];
    const batch = await appliedBatch(kit, ws, member.user, member, "contacts", names.map((n) => ({ action: "create" as const, data: { first_name: n, email: `${n}@undo.test` } })));
    const id: Record<string, string> = {};
    for (const n of names) id[n] = await contactIdByEmail(kit, ws, `${n}@undo.test`);

    await kit.seed("insert into person_edits (workspace_id, record_table, record_id, field, value, edited_by) values ($1, 'contacts', $2, 'title', 'Boss', $3)", [ws, id.edited, member.user]);
    await kit.seed("insert into notes (workspace_id, body, contact_id) values ($1, 'called', $2)", [ws, id.noted]);
    await kit.seed("insert into deals (workspace_id, name, contact_id) values ($1, 'Linked deal', $2)", [ws, id.dealt]);
    await kit.seed("insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source) values ($1, 'contacts', $2, 'likes', 'tea', now(), 'person')", [ws, id.fact]);
    const def = String(
      (await kit.seed("insert into custom_field_definitions (workspace_id, object, key, label, type) values ($1, 'contacts', 'tier', 'Tier', 'text') returning id", [ws]))[0]?.id,
    );
    await kit.seed("insert into custom_field_values (workspace_id, definition_id, record_id, value, updated_by) values ($1, $2, $3, 'gold', $4)", [ws, def, id.custom, member.user]);
    const checkDeal = String((await kit.seed("insert into deals (workspace_id, name, contact_id) values ($1, 'Check deal', $2) returning id", [ws, id.check]))[0]?.id);
    await kit.seed("insert into capture_items (workspace_id, source_id, sender, status) values ($1, 'src-undo', 'a@b.test', 'held')", [ws]);
    await kit.seed("insert into stage_checks (workspace_id, source_id, deal_id, outcome) values ($1, 'src-undo', $2, 'none')", [ws, checkDeal]);
    const talkDeal = String((await kit.seed("insert into deals (workspace_id, name, contact_id) values ($1, 'Talk deal', $2) returning id", [ws, id.transcript]))[0]?.id);
    await kit.seed("insert into transcripts (workspace_id, title, format, deal_id) values ($1, 'Call', 'vtt', $2)", [ws, talkDeal]);
    await kit.seed("delete from contacts where id = $1", [id.gone]);

    const res = await undo(admin.cookie, batch);
    expect(res.status).toBe(200);
    const answer = (await res.json()) as UndoAnswer;
    expect(answer.counts).toEqual({ deleted: 1, restored: 0, kept: 7, missing: 1 });
    expect(answer.undone.map((u) => [u.recordId, u.outcome]).sort()).toEqual(
      [
        [id.plain, "deleted"],
        [id.gone, "record_missing"],
      ].sort(),
    );
    const reason = new Map(answer.kept.map((k) => [k.recordId, k.reason]));
    expect(reason.get(id.edited ?? "")).toBe("edited");
    for (const n of ["noted", "dealt", "fact", "custom", "check", "transcript"]) expect(reason.get(id[n] ?? ""), n).toBe("linked");
    expect(await kit.count("select 1 from contacts where workspace_id = $1 and id <> all($2)", [ws, [id.plain, id.gone]])).toBe(7);
    expect(await kit.count("select 1 from contacts where id = $1", [id.plain])).toBe(0);
    expect(await kit.count("select 1 from facts where subject_id = $1", [id.fact])).toBe(1);
    expect(await kit.count("select 1 from custom_field_values where record_id = $1", [id.custom])).toBe(1);
    expect(await kit.count("select 1 from stage_checks where deal_id = $1", [checkDeal])).toBe(1);
    expect(await kit.count("select 1 from transcripts where deal_id = $1", [talkDeal])).toBe(1);
  });

  it("IMP-40 a field changed since the apply is kept", async () => {
    const { ws, member, admin } = await kit.newWorkspace();
    const first = String((await kit.seed("insert into contacts (workspace_id, first_name, phone) values ($1, 'One', '111') returning id", [ws]))[0]?.id);
    const second = String((await kit.seed("insert into contacts (workspace_id, first_name, phone) values ($1, 'Two', '111') returning id", [ws]))[0]?.id);
    const batchOne = await phoneAndTitleBatch(ws, member.user, member, first);
    const batchTwo = await phoneAndTitleBatch(ws, member.user, member, second);
    expect(await contactField(first, "title")).toBe("CEO");

    // a person replaces the title after the apply
    await kit.seed("update contacts set title = 'Boss' where id = $1", [first]);
    await kit.seed("insert into person_edits (workspace_id, record_table, record_id, field, value, edited_by) values ($1, 'contacts', $2, 'title', 'Boss', $3)", [ws, first, member.user]);
    const res = await undo(admin.cookie, batchOne);
    expect(res.status).toBe(200);
    const text = await res.text();
    const answer = JSON.parse(text) as UndoAnswer;
    expect(await contactField(first, "phone")).toBe("111");
    expect(await contactField(first, "title")).toBe("Boss");
    expect(answer.kept).toEqual([{ rowNumber: 1, recordId: first, reason: "edited", fields: ["title"] }]);
    expect(answer.counts).toMatchObject({ restored: 0, kept: 1 });
    expect((await undoRowStates(kit, batchOne))[0]?.undo_outcome).toBe("kept");
    for (const cell of ["CEO", "Boss"]) expect(text).not.toContain(cell);

    // another write changed the phone: it stays, with reason changed
    await kit.seed("update contacts set phone = '333' where id = $1", [second]);
    const other = await undo(admin.cookie, batchTwo);
    expect(other.status).toBe(200);
    const otherAnswer = (await other.json()) as UndoAnswer;
    expect(await contactField(second, "phone")).toBe("333");
    expect(await contactField(second, "title")).toBeNull();
    expect(otherAnswer.kept).toEqual([{ rowNumber: 1, recordId: second, reason: "changed", fields: ["phone"] }]);
  });

  it("IMP-41 an unused company goes, a shared one stays", async () => {
    const { ws, member, admin } = await kit.newWorkspace();
    const companies = ["Acme", "Beta", "Gamma", "Delta"];
    const batch = await appliedBatch(kit, ws, member.user, member, "deals", companies.map((c) => ({ action: "create" as const, data: { name: `${c} deal`, company_name: c } })));
    const id: Record<string, string> = {};
    for (const c of companies) id[c] = String((await kit.pool().query("select id from companies where workspace_id = $1 and name = $2", [ws, c])).rows[0]?.id);

    await kit.seed("insert into contacts (workspace_id, first_name, company_id) values ($1, 'Ola', $2)", [ws, id.Beta]);
    await kit.seed("insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source) values ($1, 'companies', $2, 'size', 'big', now(), 'person')", [ws, id.Gamma]);
    const def = String(
      (await kit.seed("insert into custom_field_definitions (workspace_id, object, key, label, type) values ($1, 'companies', 'tier', 'Tier', 'text') returning id", [ws]))[0]?.id,
    );
    await kit.seed("insert into custom_field_values (workspace_id, definition_id, record_id, value, updated_by) values ($1, $2, $3, 'gold', $4)", [ws, def, id.Delta, member.user]);

    const res = await undo(admin.cookie, batch);
    expect(res.status).toBe(200);
    const answer = (await res.json()) as UndoAnswer;
    expect(await kit.count("select 1 from companies where id = $1", [id.Acme])).toBe(0);
    expect(await ids("select id from companies where workspace_id = $1 order by name", [ws])).toEqual([id.Beta, id.Delta, id.Gamma]);
    expect(await kit.count("select 1 from facts where subject_id = $1", [id.Gamma])).toBe(1);
    expect(await kit.count("select 1 from custom_field_values where record_id = $1", [id.Delta])).toBe(1);
    for (const c of ["Beta", "Gamma", "Delta"]) expect(answer.kept.filter((k) => k.recordId === id[c]).map((k) => k.reason), c).toEqual(["linked"]);
    expect(answer.kept.some((k) => k.recordId === id.Acme)).toBe(false);
    expect(await kit.count("select 1 from deals where workspace_id = $1", [ws])).toBe(0);
  });

  it("IMP-42 two concurrent undos and a third", async () => {
    const { ws, member, admin } = await kit.newWorkspace();
    const rows = Array.from({ length: 10 }, (_, i) => ({ action: "create" as const, data: { first_name: `Once${i}`, email: `once${i}@x.test` } }));
    const batch = await appliedBatch(kit, ws, member.user, member, "contacts", rows);

    const [one, two] = await Promise.all([undo(admin.cookie, batch), undo(admin.cookie, batch)]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    const loser = one.status === 409 ? one : two;
    expect(await loser.json()).toEqual({ error: "already_undone" });
    const third = await undo(admin.cookie, batch);
    expect(third.status).toBe(409);
    expect(await third.json()).toEqual({ error: "already_undone" });
    expect(await kit.count("select 1 from contacts where workspace_id = $1", [ws])).toBe(0);
    expect(await kit.count("select 1 from audit_events where workspace_id = $1 and table_name = 'import_undo'", [ws])).toBe(1);
  }, 30_000);

  it("IMP-43 old, previewed and partial batches", async () => {
    const { ws, member, admin } = await kit.newWorkspace();
    const old = await appliedBatch(kit, ws, member.user, member, "contacts", [{ action: "create", data: { first_name: "Old", email: "old@x.test" } }]);
    await kit.seed("update import_batches set applied_at = now() - interval '8 days' where id = $1", [old]);
    const previewed = await seedBatch(kit, ws, member.user, "contacts", [{ action: "create", data: { first_name: "Prev", email: "prev@x.test" } }]);
    const digest = await kit.recordDigest(ws);

    const expired = await undo(admin.cookie, old);
    expect(expired.status).toBe(409);
    expect(await expired.json()).toEqual({ error: "undo_expired" });
    const notApplicable = await undo(admin.cookie, previewed);
    expect(notApplicable.status).toBe(409);
    expect(await notApplicable.json()).toEqual({ error: "not_applicable" });
    expect(await kit.recordDigest(ws)).toEqual(digest);
    expect(await kit.count("select 1 from import_batches where id = any($1) and status in ('committed', 'previewed') and undone_at is null", [[old, previewed]])).toBe(2);
    expect(await kit.count("select 1 from audit_events where workspace_id = $1 and table_name = 'import_undo'", [ws])).toBe(0);

    const partial = await appliedBatch(kit, ws, member.user, member, "contacts", [
      { action: "create", data: { first_name: "Done", email: "done@x.test" } },
      { action: "create", data: { first_name: "Failed", email: "failed@x.test" } },
    ]);
    const doneId = await contactIdByEmail(kit, ws, "done@x.test");
    await kit.seed("delete from contacts where workspace_id = $1 and email = 'failed@x.test'", [ws]);
    await kit.seed("update import_rows set applied_at = null, result_record_id = null, apply_error = 'write_failed' where batch_id = $1 and row_number = 2", [partial]);
    await kit.seed("update import_batches set status = 'partial' where id = $1", [partial]);

    const res = await undo(admin.cookie, partial);
    expect(res.status).toBe(200);
    const answer = (await res.json()) as UndoAnswer;
    expect(answer.counts).toEqual({ deleted: 1, restored: 0, kept: 0, missing: 0 });
    expect(answer.undone).toEqual([{ rowNumber: 1, recordId: doneId, outcome: "deleted" }]);
    expect((await undoRowStates(kit, partial)).map((r) => r.undo_outcome)).toEqual(["deleted", null]);
    expect(await kit.count("select 1 from contacts where id = $1", [doneId])).toBe(0);
  });

  it("IMP-46 one import_undo event", async () => {
    const { ws, member, admin } = await kit.newWorkspace();
    const batch = await appliedBatch(kit, ws, member.user, member, "contacts", [
      { action: "create", data: { first_name: "Zelda", email: "zelda@hyrule.test" } },
      { action: "create", data: { first_name: "Link", email: "link@hyrule.test" } },
      { action: "create", data: { first_name: "Ganon", email: "ganon@hyrule.test" } },
    ]);
    expect((await undo(admin.cookie, batch)).status).toBe(200);

    const events = (await kit.pool().query("select * from audit_events where workspace_id = $1 and table_name = 'import_undo'", [ws])).rows;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ row_id: batch, operation: "update", actor_kind: "person" });
    const text = JSON.stringify(events[0]);
    for (const secret of ["Zelda", "Link", "Ganon", "hyrule.test"]) expect(text).not.toContain(secret);
  });
});
