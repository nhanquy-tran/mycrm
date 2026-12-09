import { describe, expect, it } from "vitest";
import { pgMemoryStore } from "../memory";
import { enabled, useMergeDb } from "./merge-kit.test";

type Row = Record<string, unknown>;
type NewFact = { predicate: string; object: string; source?: "person" | "ai"; from: string; to?: string; evidenceId?: string };

describe.skipIf(!enabled)("merge moves facts", () => {
  const kit = useMergeDb();

  const evidence = async (ws: string, contactId: string, field: string): Promise<string> =>
    String(
      (
        await kit.pool().query(
          `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
           values ($1, 'contacts', $2, $3, 'v', 'message', 'm-1', 'quote', 'model-x', 'task-x', 0.9) returning id`,
          [ws, contactId, field],
        )
      ).rows[0].id,
    );
  const fact = async (ws: string, subject: string, f: NewFact): Promise<string> =>
    String(
      (
        await kit.pool().query(
          `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, valid_to, retired_at, source, evidence_id)
           values ($1, 'contacts', $2, $3, $4, $5, $6, $6, $7, $8) returning id`,
          [ws, subject, f.predicate, f.object, `${f.from}T00:00:00Z`, f.to ? `${f.to}T00:00:00Z` : null, f.source ?? "person", f.evidenceId ?? null],
        )
      ).rows[0].id,
    );
  const factRows = async (where: string, params: unknown[]): Promise<Row[]> =>
    (await kit.pool().query(`select * from facts where ${where} order by id`, params)).rows;
  const accept = (cookie: string, suggestion: string) => kit.call(cookie, "POST", `/merge-suggestions/${suggestion}/accept`);
  const pair = async (ws: string) => {
    const k = await kit.contact(ws, { first: "Kay", ageMinutes: 60 });
    const d = await kit.contact(ws, { first: "Kay", ageMinutes: 10 });
    return { k, d, s: await kit.suggestion(ws, k, d) };
  };

  it("MEM-61 person facts move, AI facts go with the removed contact", async () => {
    const { ws, member } = await kit.newWorkspace();
    const pool = kit.pool();
    const { k, d, s } = await pair(ws);
    const hobby = await fact(ws, d, { predicate: "hobby", object: "Sailing", from: "2024-01-01" });
    const title = await fact(ws, d, { predicate: "title", object: "Intern", from: "2024-01-01", to: "2024-03-01" });
    const phone = await fact(ws, d, { predicate: "phone", object: "111", from: "2024-02-01", source: "ai", evidenceId: await evidence(ws, d, "phone") });
    const city = await fact(ws, k, { predicate: "city", object: "Oslo", from: "2024-02-01", source: "ai", evidenceId: await evidence(ws, k, "city") });
    const cols = "id, predicate, object, source, valid_from, valid_to, recorded_at, retired_at, evidence_id";
    const snap = async (ids: string[]) => (await pool.query(`select ${cols} from facts where id = any($1) order by id`, [ids])).rows;
    const movedBefore = await snap([hobby, title]);
    const cityBefore = await factRows("id = $1", [city]);

    const res = await accept(member.cookie, s);

    expect(res.status).toBe(200);
    expect(await snap([hobby, title])).toEqual(movedBefore);
    expect((await factRows("id = any($1)", [[hobby, title]])).map((r) => r.subject_id)).toEqual([k, k]);
    expect(await factRows("subject_id = $1", [d])).toEqual([]);
    expect(await factRows("id = $1", [phone])).toEqual([]);
    expect((await pool.query("select 1 from field_values where record_id = $1", [d])).rowCount).toBe(0);
    expect(await factRows("id = $1", [city])).toEqual(cityBefore);
    for (const id of [hobby, title]) {
      const audit = await pool.query(
        "select 1 from audit_events where workspace_id = $1 and table_name = 'facts' and operation = 'update' and row_id = $2 and actor_id = $3 and changed_columns @> array['subject_id']",
        [ws, id, member.user],
      );
      expect(audit.rowCount, id).toBeGreaterThanOrEqual(1);
    }
  });

  it("MEM-65 a merge and asserts on both contacts run at once", async () => {
    const { ws, member } = await kit.newWorkspace();
    const store = pgMemoryStore(kit.pool());
    const allowed = ["conflict", "subject_not_found"];
    const person = { kind: "person" as const, id: member.user };
    for (let round = 0; round < 3; round++) {
      const { k, d, s } = await pair(ws);
      await fact(ws, d, { predicate: "stage", object: "Lead", from: "2024-01-01" });

      const [accepted, assertK, assertD] = await Promise.allSettled([
        accept(member.cookie, s),
        store.assertFact(ws, { subjectType: "contacts", subjectId: k, predicate: "stage", object: "Won", source: "person" }, person),
        store.assertFact(ws, { subjectType: "contacts", subjectId: d, predicate: "title", object: "Buyer", source: "person" }, person),
      ]);

      expect(accepted.status).toBe("fulfilled");
      expect(accepted.status === "fulfilled" ? accepted.value.status : 0).toBe(200);
      for (const r of [assertK, assertD]) {
        if (r.status === "rejected") expect(allowed).toContain((r.reason as { code?: string }).code);
      }
      const stage = await factRows("subject_id = $1 and predicate = 'stage'", [k]);
      expect(stage.filter((r) => r.retired_at === null)).toHaveLength(1);
      expect(stage.map((r) => r.object)).toContain("Lead");
      if (assertK.status === "fulfilled") expect(stage.map((r) => r.object).sort()).toEqual(["Lead", "Won"]);
      const title = await factRows("predicate = 'title' and object = 'Buyer' and workspace_id = $1 and subject_id in ($2, $3)", [ws, k, d]);
      if (assertD.status === "fulfilled") {
        expect(title.map((r) => r.subject_id)).toEqual([k]);
      } else {
        expect(title).toEqual([]);
      }
    }
  });

  it("MEM-66 a failure while re-pointing rolls the merge back", async () => {
    const { ws, member } = await kit.newWorkspace();
    const pool = kit.pool();
    const { k, d, s } = await pair(ws);
    const founder = await fact(ws, d, { predicate: "title", object: "Founder", from: "2024-03-01" });
    const ceo = await fact(ws, k, { predicate: "title", object: "CEO", from: "2024-01-01" });
    const fn = `fail_move_${d.replace(/-/g, "")}`;
    await pool.query(`create function ${fn}() returns trigger language plpgsql as $$ begin raise exception 'forced failure'; end $$`);
    await pool.query(
      `create trigger ${fn} before update of subject_id on facts for each row when (old.subject_id = '${d}' and new.subject_id is distinct from old.subject_id) execute function ${fn}()`,
    );
    let res: Response;
    try {
      res = await accept(member.cookie, s);
    } finally {
      await pool.query(`drop trigger ${fn} on facts`);
      await pool.query(`drop function ${fn}()`);
    }

    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "unavailable" });
    expect(text).not.toContain("Founder");
    expect((await pool.query("select status from merge_suggestions where id = $1", [s])).rows[0].status).toBe("pending");
    expect((await pool.query("select 1 from contacts where id = $1", [d])).rowCount).toBe(1);
    const dFacts = await factRows("id = $1", [founder]);
    expect(dFacts).toHaveLength(1);
    expect(dFacts[0]?.subject_id).toBe(d);
    expect(dFacts[0]?.retired_at).toBeNull();
    const kFacts = await factRows("id = $1", [ceo]);
    expect(kFacts[0]?.subject_id).toBe(k);
    expect(kFacts[0]?.retired_at).toBeNull();
  });
});
