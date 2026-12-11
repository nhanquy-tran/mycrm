import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createRecordsApi, createViewsApi, type RecordsResult } from "../../apps/web/src/api";
import { enabled, useContract } from "./kit";

const ok = <T>(r: RecordsResult<T>): T => {
  if (r.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return r.value;
};

describe.skipIf(!enabled)("contract: records", () => {
  const kit = useContract();

  const member = async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    return { ws, m, api: createRecordsApi(m.fetch) };
  };

  const seedStages = async (ws: string, user: string, names: string[]) => {
    const rows = await kit.inWorkspace(
      ws,
      async (c) =>
        (
          await c.query<{ id: string }>(
            `insert into pipeline_stages (workspace_id, name, position)
             select $1, n, o::int from unnest($2::text[]) with ordinality as t(n, o) returning id`,
            [ws, names],
          )
        ).rows,
      user,
    );
    return rows.map((r) => r.id);
  };

  it("REC-03 records.createContact creates the contact and stores it", async () => {
    const { ws, api } = await member();
    const c = ok(await api.createContact({ firstName: "Ana", lastName: "Lima", email: "ana@acme.test" }));
    expect(c).toMatchObject({ firstName: "Ana", lastName: "Lima", email: "ana@acme.test", companyId: null });
    expect(await kit.owner("select first_name, email from contacts where id = $1 and workspace_id = $2", [c.id, ws])).toEqual([
      { first_name: "Ana", email: "ana@acme.test" },
    ]);
  });

  it("REC-08 records.createContact maps a validation 400 to the fields message", async () => {
    const { api } = await member();
    expect(await api.createContact({})).toEqual({ kind: "error", message: "Check the fields and try again." });
  });

  it("REC-07 records.createContact maps a viewer's 403 to the role message", async () => {
    const ws = await kit.newWorkspace();
    const viewer = await kit.as(ws, "viewer");
    expect(await createRecordsApi(viewer.fetch).createContact({ firstName: "No" })).toEqual({
      kind: "error",
      message: "Your role can't change records.",
    });
    expect(await kit.owner("select id from contacts where workspace_id = $1", [ws])).toEqual([]);
  });

  it("REC-10 records.listContacts returns the page and its cursor", async () => {
    const { api } = await member();
    const c = ok(await api.createContact({ firstName: "Listed" }));
    expect(ok(await api.listContacts())).toEqual({ items: [c], next: null });
  });

  it("REC-03 records.getContact returns the contact and maps an unknown id to not_found", async () => {
    const { api } = await member();
    const c = ok(await api.createContact({ firstName: "Got" }));
    expect(ok(await api.getContact(c.id))).toEqual(c);
    expect(await api.getContact(randomUUID())).toEqual({ kind: "not_found" });
  });

  it("REC-03 records.updateContact changes the contact and stores it", async () => {
    const { api } = await member();
    const c = ok(await api.createContact({ firstName: "Old" }));
    expect(ok(await api.updateContact(c.id, { title: "CEO" }))).toMatchObject({ id: c.id, title: "CEO" });
    expect(await kit.owner("select title from contacts where id = $1", [c.id])).toEqual([{ title: "CEO" }]);
  });

  it("REC-04 records.createCompany creates the company and stores it", async () => {
    const { ws, api } = await member();
    const co = ok(await api.createCompany({ name: "Acme", domain: "acme.test" }));
    expect(co).toMatchObject({ name: "Acme", domain: "acme.test" });
    expect(await kit.owner("select name from companies where id = $1 and workspace_id = $2", [co.id, ws])).toEqual([{ name: "Acme" }]);
  });

  it("REC-02 records.createCompany maps a duplicate name's 409 to the conflict message", async () => {
    const { api } = await member();
    ok(await api.createCompany({ name: "Twice" }));
    expect(await api.createCompany({ name: "Twice" })).toEqual({ kind: "error", message: "A record with this name already exists." });
  });

  it("REC-13 records.listCompanies returns the page", async () => {
    const { api } = await member();
    const co = ok(await api.createCompany({ name: "Listed Co" }));
    expect(ok(await api.listCompanies())).toEqual({ items: [co], next: null });
  });

  it("REC-04 records.getCompany returns the company", async () => {
    const { api } = await member();
    const co = ok(await api.createCompany({ name: "Got Co" }));
    expect(ok(await api.getCompany(co.id))).toEqual(co);
    expect(await api.getCompany(randomUUID())).toEqual({ kind: "not_found" });
  });

  it("REC-04 records.updateCompany changes the company and stores it", async () => {
    const { api } = await member();
    const co = ok(await api.createCompany({ name: "Before" }));
    expect(ok(await api.updateCompany(co.id, { name: "After" }))).toMatchObject({ id: co.id, name: "After" });
    expect(await kit.owner("select name from companies where id = $1", [co.id])).toEqual([{ name: "After" }]);
  });

  it("REC-21 records.listPipelineStages returns the stages in order", async () => {
    const { ws, m, api } = await member();
    const ids = await seedStages(ws, m.user, ["Lead", "Won"]);
    const page = ok(await api.listPipelineStages());
    expect(page.items.map((s) => [s.id, s.name, s.position])).toEqual([
      [ids[0], "Lead", 1],
      [ids[1], "Won", 2],
    ]);
  });

  it("REC-22 records.createDeal creates the deal with its links and stores it", async () => {
    const { ws, m, api } = await member();
    const [stage] = await seedStages(ws, m.user, ["Lead"]);
    const co = ok(await api.createCompany({ name: "Deal Co" }));
    const d = ok(await api.createDeal({ name: "Big deal", amount: "1000", stageId: stage ?? null, companyId: co.id }));
    expect(d).toMatchObject({ name: "Big deal", stageId: stage, companyId: co.id, contactId: null });
    expect(Number(d.amount)).toBe(1000);
    expect(await kit.owner("select name, stage_id from deals where id = $1", [d.id])).toEqual([{ name: "Big deal", stage_id: stage }]);
  });

  it("REC-30 records.listDeals returns the page", async () => {
    const { api } = await member();
    const d = ok(await api.createDeal({ name: "Listed deal" }));
    expect(ok(await api.listDeals())).toEqual({ items: [d], next: null });
  });

  it("REC-22 records.getDeal returns the deal and maps an unknown id to not_found", async () => {
    const { api } = await member();
    const d = ok(await api.createDeal({ name: "Got deal" }));
    expect(ok(await api.getDeal(d.id))).toEqual(d);
    expect(await api.getDeal(randomUUID())).toEqual({ kind: "not_found" });
  });

  it("REC-22 records.updateDeal changes the deal and stores it", async () => {
    const { api } = await member();
    const d = ok(await api.createDeal({ name: "Old deal" }));
    expect(ok(await api.updateDeal(d.id, { name: "New deal" }))).toMatchObject({ id: d.id, name: "New deal" });
    expect(await kit.owner("select name from deals where id = $1", [d.id])).toEqual([{ name: "New deal" }]);
  });

  it("REC-43 records.moveDeal moves the deal to the stage and stores it", async () => {
    const { ws, m, api } = await member();
    const [lead, won] = await seedStages(ws, m.user, ["Lead", "Won"]);
    const d = ok(await api.createDeal({ name: "Mover", stageId: lead ?? null }));
    expect(ok(await api.moveDeal(d.id, won ?? null))).toMatchObject({ id: d.id, stageId: won });
    expect(await kit.owner("select stage_id from deals where id = $1", [d.id])).toEqual([{ stage_id: won }]);
  });

  it("REC-23 records.createTask creates a task linked to one record and stores it", async () => {
    const { api } = await member();
    const c = ok(await api.createContact({ firstName: "Tasked" }));
    const t = ok(await api.createTask({ title: "Call back", contactId: c.id, dueAt: "2026-12-20T09:00:00.000Z" }));
    expect(t).toMatchObject({ title: "Call back", contactId: c.id, dealId: null, companyId: null, completedAt: null });
    expect(await kit.owner("select title, contact_id from tasks where id = $1", [t.id])).toEqual([{ title: "Call back", contact_id: c.id }]);
  });

  it("REC-33 records.listTasks returns the page", async () => {
    const { api } = await member();
    const c = ok(await api.createContact({ firstName: "Tasked" }));
    const t = ok(await api.createTask({ title: "Listed task", contactId: c.id }));
    expect(ok(await api.listTasks())).toEqual({ items: [t], next: null });
  });

  it("REC-23 records.getTask returns the task", async () => {
    const { api } = await member();
    const c = ok(await api.createContact({ firstName: "Tasked" }));
    const t = ok(await api.createTask({ title: "Got task", contactId: c.id }));
    expect(ok(await api.getTask(t.id))).toEqual(t);
    expect(await api.getTask(randomUUID())).toEqual({ kind: "not_found" });
  });

  it("REC-34 records.updateTask completes the task and stores it", async () => {
    const { api } = await member();
    const c = ok(await api.createContact({ firstName: "Tasked" }));
    const t = ok(await api.createTask({ title: "Finish", contactId: c.id }));
    const done = ok(await api.updateTask(t.id, { completedAt: "2026-12-10T10:00:00.000Z" }));
    expect(new Date(done.completedAt ?? "").toISOString()).toBe("2026-12-10T10:00:00.000Z");
    const rows = await kit.owner("select completed_at from tasks where id = $1", [t.id]);
    expect((rows[0]?.completed_at as Date).toISOString()).toBe("2026-12-10T10:00:00.000Z");
  });
});

describe.skipIf(!enabled)("contract: saved views and table", () => {
  const kit = useContract();

  const member = async () => {
    const ws = await kit.newWorkspace();
    const m = await kit.as(ws, "member");
    return { ws, m, records: createRecordsApi(m.fetch), views: createViewsApi(m.fetch) };
  };

  it("REC-51 views.queryTable filters the table by the query", async () => {
    const { records, views } = await member();
    const ana = ok(await records.createContact({ firstName: "Ana" }));
    ok(await records.createContact({ firstName: "Bruno" }));
    expect(ok(await views.queryTable("contacts", { q: "ana" }))).toEqual({ items: [ana], next: null });
  });

  it("REC-53 views.queryTable maps a bad filter's 400 to the fields message", async () => {
    const { views } = await member();
    expect(await views.queryTable("contacts", { companyId: "not-a-uuid" })).toEqual({
      kind: "error",
      message: "Check the fields and try again.",
    });
  });

  it("REC-52 views.createView saves the view for the caller and stores it", async () => {
    const { ws, m, views } = await member();
    const v = ok(await views.createView({ entity: "contacts", name: "Anas", filters: { q: "ana" } }));
    expect(v).toMatchObject({ entity: "contacts", name: "Anas", filters: { q: "ana" } });
    expect(await kit.owner("select user_id, name from saved_views where id = $1 and workspace_id = $2", [v.id, ws])).toEqual([
      { user_id: m.user, name: "Anas" },
    ]);
  });

  it("REC-52 views.listViews returns only the caller's views", async () => {
    const { ws, views } = await member();
    const mine = ok(await views.createView({ entity: "deals", name: "Mine", filters: {} }));
    const other = await kit.as(ws, "member");
    ok(await createViewsApi(other.fetch).createView({ entity: "deals", name: "Theirs", filters: {} }));
    expect(ok(await views.listViews())).toEqual({ items: [mine], next: null });
  });

  it("REC-52 views.deleteView deletes the view and maps a second delete to not_found", async () => {
    const { views } = await member();
    const v = ok(await views.createView({ entity: "companies", name: "Gone", filters: {} }));
    expect(await views.deleteView(v.id)).toEqual({ kind: "ok", value: null });
    expect(await kit.owner("select id from saved_views where id = $1", [v.id])).toEqual([]);
    expect(await views.deleteView(v.id)).toEqual({ kind: "not_found" });
  });

  it("REC-54 views.listPipelineStages returns the stages for the stage filter", async () => {
    const { ws, m, views } = await member();
    await kit.inWorkspace(ws, (c) => c.query("insert into pipeline_stages (workspace_id, name, position) values ($1, 'Only', 1)", [ws]), m.user);
    const page = ok(await views.listPipelineStages());
    expect(page.items.map((s) => s.name)).toEqual(["Only"]);
  });
});
