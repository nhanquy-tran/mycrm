import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pgEntityResolver } from "./index";
import { enabled, useMergeDb } from "./merge.kit.test";

type View = { id: string; score: number; reason: string; status: string; keep: { id: string }; drop: { id: string } };
type Page = { suggestions: View[]; next: string | null };

describe.skipIf(!enabled)("merge suggestion routes", () => {
  const kit = useMergeDb();

  const count = async (table: string, ws: string, where = "true") =>
    Number((await kit.pool().query(`select count(*)::int as n from ${table} where workspace_id = $1 and ${where}`, [ws])).rows[0].n);
  const exists = async (id: string) => (await kit.pool().query("select 1 from contacts where id = $1", [id])).rowCount === 1;
  const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;
  const resolve = (ws: string, address: string) =>
    pgEntityResolver(kit.pool()).resolveParticipant({ workspaceId: ws, address, displayName: null, signature: null });

  const evidence = (ws: string, contactId: string, field: string, value: string) =>
    kit
      .pool()
      .query(
        `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
         values ($1, 'contacts', $2, $3, $4, 'message', 'm-1', 'quote', 'model-x', 'task-x', 0.9)`,
        [ws, contactId, field, value],
      );

  // K older than D; D carries an identity, a second email, a deal, a task, a note and evidence
  const seedMergeable = async (ws: string) => {
    const pool = kit.pool();
    const k = await kit.contact(ws, { first: "Kay", email: "k@acme.com", title: "CEO", ageMinutes: 60 });
    const d = await kit.contact(ws, { first: "Kay", email: "dd@acme.com", title: "Intern", ageMinutes: 10 });
    await pool.query("insert into entity_identities (workspace_id, kind, value, contact_id) values ($1, 'email', 'd@acme.com', $2)", [ws, d]);
    const deal = String((await pool.query("insert into deals (workspace_id, name, contact_id) values ($1, 'Deal', $2) returning id", [ws, d])).rows[0].id);
    const task = String((await pool.query("insert into tasks (workspace_id, title, contact_id) values ($1, 'Task', $2) returning id", [ws, d])).rows[0].id);
    const note = String((await pool.query("insert into notes (workspace_id, body, contact_id) values ($1, 'Note', $2) returning id", [ws, d])).rows[0].id);
    await evidence(ws, d, "title", "Intern");
    await evidence(ws, k, "title", "CEO");
    const s = await kit.suggestion(ws, k, d);
    return { k, d, deal, task, note, s };
  };

  it("ENT-34 the list pages by cursor and rejects bad parameters", async () => {
    const { ws, member } = await kit.newWorkspace();
    const pairs: { older: string; newer: string; s: string }[] = [];
    for (let i = 0; i < 4; i++) {
      const older = await kit.contact(ws, { first: `Old${i}`, ageMinutes: 100 });
      const newer = await kit.contact(ws, { first: `New${i}`, ageMinutes: 50 });
      // suggestion 0 is the newest; 3 is the rejected one
      const s = await kit.suggestion(ws, older, newer, { ageMinutes: i * 5, status: i === 3 ? "rejected" : "pending" });
      pairs.push({ older, newer, s });
    }
    const get = (q: string) => kit.call(member.cookie, "GET", `/merge-suggestions${q}`);

    const first = (await (await get("?limit=2")).json()) as Page;
    expect(first.suggestions.map((s) => s.id)).toEqual([pairs[0]?.s, pairs[1]?.s]);
    expect(first.next).toEqual(expect.any(String));
    const second = (await (await get(`?limit=2&cursor=${encodeURIComponent(String(first.next))}`)).json()) as Page;
    expect(second.suggestions.map((s) => s.id)).toEqual([pairs[2]?.s]);
    expect(second.next).toBeNull();
    for (const v of [...first.suggestions, ...second.suggestions]) {
      const p = pairs.find((x) => x.s === v.id);
      expect(v.status).toBe("pending");
      expect(v.keep.id).toBe(p?.older);
      expect(v.drop.id).toBe(p?.newer);
      expect(v.score).toBe(95);
      expect(v.reason).toBe("same_email");
    }
    const rejected = (await (await get("?status=rejected")).json()) as Page;
    expect(rejected.suggestions.map((s) => s.id)).toEqual([pairs[3]?.s]);

    for (const bad of ["?status=bogus", "?limit=0", "?cursor=x"]) expect((await get(bad)).status, bad).toBe(400);
  });

  it("ENT-35 accept keeps the older contact and moves identities and links", async () => {
    const { ws, member } = await kit.newWorkspace();
    const pool = kit.pool();
    const { k, d, deal, task, note, s } = await seedMergeable(ws);
    const e = await kit.contact(ws, { first: "Other", ageMinutes: 5 });
    const second = await kit.suggestion(ws, d, e, { reason: "same_phone", score: 60 });
    const kEvidenceBefore = (await pool.query("select id, value, field from field_values where record_id = $1 order by id", [k])).rows;
    const contactsBefore = await count("contacts", ws);

    const res = await kit.call(member.cookie, "POST", `/merge-suggestions/${s}/accept`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ keepId: k });

    expect(await exists(d)).toBe(false);
    expect((await pool.query("select contact_id from entity_identities where workspace_id = $1 and value = 'd@acme.com'", [ws])).rows[0].contact_id).toBe(k);
    expect((await pool.query("select contact_id from deals where id = $1", [deal])).rows[0].contact_id).toBe(k);
    expect((await pool.query("select contact_id from tasks where id = $1", [task])).rows[0].contact_id).toBe(k);
    expect((await pool.query("select contact_id from notes where id = $1", [note])).rows[0].contact_id).toBe(k);
    expect((await pool.query("select title from contacts where id = $1", [k])).rows[0].title).toBe("CEO");
    expect((await pool.query("select id, value, field from field_values where record_id = $1 order by id", [k])).rows).toEqual(kEvidenceBefore);
    expect(await count("field_values", ws, `record_id = '${d}'`)).toBe(0);
    expect(await count("merge_suggestions", ws, `id in ('${s}', '${second}')`)).toBe(0);
    const audit = async (table: string, rowId: string, op: string) =>
      Number((await pool.query("select count(*)::int as n from audit_events where workspace_id = $1 and table_name = $2 and row_id = $3 and operation = $4", [ws, table, rowId, op])).rows[0].n);
    expect(await audit("merge_suggestions", s, "update")).toBeGreaterThanOrEqual(1);
    expect(await audit("contacts", d, "delete")).toBe(1);

    expect((await resolve(ws, "d@acme.com")).contactId).toBe(k);
    expect((await resolve(ws, "dd@acme.com")).contactId).toBe(k);
    expect(await count("contacts", ws)).toBe(contactsBefore - 1);
  });

  it("ENT-36 repeated, concurrent and unknown decisions are refused and a concurrent resolve does not deadlock", async () => {
    const { ws, member } = await kit.newWorkspace();
    const pool = kit.pool();
    const { k, d, s } = await seedMergeable(ws);
    const t1 = await kit.contact(ws, { first: "Tee", ageMinutes: 30 });
    const t2 = await kit.contact(ws, { first: "Tee", ageMinutes: 20 });
    const t = await kit.suggestion(ws, t1, t2, { status: "rejected" });
    const contactsBefore = await count("contacts", ws);
    const deletesBefore = await count("audit_events", ws, "table_name = 'contacts' and operation = 'delete'");

    const accept = (id: string) => kit.call(member.cookie, "POST", `/merge-suggestions/${id}/accept`);
    const [a1, a2, resolved] = await Promise.all([accept(s), accept(s), resolve(ws, "d@acme.com")]);
    expect([a1.status, a2.status].sort()).toEqual([200, 404]);
    const loser = a1.status === 404 ? a1 : a2;
    expect(await errorOf(loser)).toBe("not_found");
    expect(resolved.contactId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(await count("merge_suggestions", ws, `id = '${s}'`)).toBe(0);
    expect((await resolve(ws, "d@acme.com")).contactId).toBe(k);
    expect(await exists(d)).toBe(false);

    const decided = await accept(t);
    expect(decided.status).toBe(409);
    expect(await errorOf(decided)).toBe("already_decided");
    expect((await accept("not-a-uuid")).status).toBe(404);
    const unknown = await accept(randomUUID());
    expect(unknown.status).toBe(404);
    expect(await errorOf(unknown)).toBe("not_found");

    expect(await count("contacts", ws)).toBe(contactsBefore - 1);
    expect(await count("audit_events", ws, "table_name = 'contacts' and operation = 'delete'")).toBe(deletesBefore + 1);
    expect((await pool.query("select status from merge_suggestions where id = $1", [t])).rows[0].status).toBe("rejected");
  });

  it("ENT-37 reject keeps both contacts", async () => {
    const { ws, member } = await kit.newWorkspace();
    const pool = kit.pool();
    const { k, d, s } = await seedMergeable(ws);
    const snapshot = async () => ({
      contacts: (await pool.query("select * from contacts where workspace_id = $1 order by id", [ws])).rows,
      identities: (await pool.query("select * from entity_identities where workspace_id = $1 order by id", [ws])).rows,
    });
    const before = await snapshot();

    const res = await kit.call(member.cookie, "POST", `/merge-suggestions/${s}/reject`);
    expect(res.status).toBe(204);
    const row = (await pool.query("select status, decided_at from merge_suggestions where id = $1", [s])).rows[0];
    expect(row.status).toBe("rejected");
    expect(row.decided_at).not.toBeNull();
    expect(await snapshot()).toEqual(before);
    expect(await exists(k)).toBe(true);
    expect(await exists(d)).toBe(true);
    const list = (await (await kit.call(member.cookie, "GET", "/merge-suggestions")).json()) as Page;
    expect(list.suggestions.map((v) => v.id)).not.toContain(s);
  });

  it("ENT-39 a failure mid-accept rolls everything back", async () => {
    const { ws, member } = await kit.newWorkspace();
    const pool = kit.pool();
    const { k, d, deal, task, note, s } = await seedMergeable(ws);
    const fn = `fail_merge_${d.replace(/-/g, "")}`;
    await pool.query(`create function ${fn}() returns trigger language plpgsql as $$ begin raise exception 'forced failure'; end $$`);
    await pool.query(`create trigger ${fn} before delete on contacts for each row when (old.id = '${d}') execute function ${fn}()`);
    try {
      const res = await kit.call(member.cookie, "POST", `/merge-suggestions/${s}/accept`);
      expect(res.status).toBe(503);
    } finally {
      await pool.query(`drop trigger ${fn} on contacts`);
      await pool.query(`drop function ${fn}()`);
    }

    expect((await pool.query("select status from merge_suggestions where id = $1", [s])).rows[0].status).toBe("pending");
    expect(await exists(k)).toBe(true);
    expect(await exists(d)).toBe(true);
    const link = async (table: string, id: string) => (await pool.query(`select contact_id from ${table} where id = $1`, [id])).rows[0].contact_id;
    expect(await link("deals", deal)).toBe(d);
    expect(await link("tasks", task)).toBe(d);
    expect(await link("notes", note)).toBe(d);
    expect((await pool.query("select contact_id from entity_identities where workspace_id = $1 and value = 'd@acme.com'", [ws])).rows[0].contact_id).toBe(d);
    expect(await count("entity_identities", ws, `contact_id = '${k}'`)).toBe(0);
  });
});
