import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeQuotesForSources } from "../evidence";
import { withWorkspace } from "../workspaces";
import { listFactsPage, MemoryError } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("memory facts read (database)", () => {
  let pool: pg.Pool;

  beforeAll(() => {
    pool = createPool(url as string);
  });
  afterAll(async () => {
    await pool?.end();
  });

  const newWorkspace = async () => {
    const ws = randomUUID();
    await pool.query("insert into workspaces (id, name) values ($1, 'Facts read')", [ws]);
    return ws;
  };
  const contact = async (ws: string) =>
    String((await pool.query("insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id", [ws])).rows[0].id);
  const evidence = async (ws: string, recordId: string) =>
    String(
      (
        await pool.query(
          `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
           values ($1, 'contacts', $2, 'email', 'v', 'message', 'm1', 'the quote', 'test-model', 'extract', 0.8) returning id`,
          [ws, recordId],
        )
      ).rows[0].id,
    );
  const fact = async (
    ws: string,
    subject: string,
    predicate: string,
    object: string,
    validFrom: string,
    validTo: string | null,
    recordedAt: string,
    source: "person" | "ai" = "person",
    evidenceId: string | null = null,
  ) =>
    String(
      (
        await pool.query(
          `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, valid_to, recorded_at, retired_at, source, evidence_id)
           values ($1, 'contacts', $2, $3, $4, $5, $6, $7, $6, $8, $9) returning id`,
          [ws, subject, predicate, object, validFrom, validTo, recordedAt, source, evidenceId],
        )
      ).rows[0].id,
    );
  const page = (ws: string, subject: string, extra: { asOf?: string; cursor?: string } = {}) =>
    listFactsPage(pool, ws, { subjectType: "contacts", subjectId: subject, ...extra });

  it("MEM-20 lists active and retired facts with evidence confidence", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const ev = await evidence(ws, c);
    const retired = await fact(ws, c, "stage", "Lead", "2026-01-01T00:00:00Z", "2026-03-01T00:00:00Z", "2026-01-01T00:00:00Z");
    const ai = await fact(ws, c, "stage", "Customer", "2026-03-01T00:00:00Z", null, "2026-03-01T00:00:00Z", "ai", ev);
    const personFact = await fact(ws, c, "title", "CEO", "2026-04-01T00:00:00Z", null, "2026-04-01T00:00:00Z");

    const result = await page(ws, c);

    // newest recorded_at first: person (April), ai (March), retired (January)
    expect(result.items.map((i) => i.id)).toEqual([personFact, ai, retired]);
    expect(result.next).toBeNull();
    const [p, a, r] = result.items;
    expect(a?.source).toBe("ai");
    expect(a?.confidence).toBe(0.8);
    expect(a?.model).toBe("test-model");
    expect(a?.sourceType).toBe("message");
    expect(a?.quote).toBe("the quote");
    expect(r?.validTo).toBeTruthy();
    expect(r?.retiredAt).toBeTruthy();
    expect(p?.source).toBe("person");
    expect(p?.confidence ?? null).toBeNull();
    expect(p?.validTo).toBeNull();
  });

  it("MEM-20 pages with a cursor and refuses a malformed one", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    // 60 retired facts, recorded one second apart: no active-predicate uniqueness applies to retired rows
    await pool.query(
      `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, valid_to, recorded_at, retired_at, source)
       select $1, 'contacts', $2, 'stage', 'v' || i, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z',
              timestamptz '2026-01-01T00:00:00Z' + i * interval '1 second', '2026-01-02T00:00:00Z', 'person'
       from generate_series(1, 60) as i`,
      [ws, c],
    );

    const first = await page(ws, c);
    expect(first.items).toHaveLength(50);
    expect(first.next).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z_[0-9a-f-]{36}$/);
    const second = await page(ws, c, { cursor: first.next as string });
    expect(second.items).toHaveLength(10);
    expect(second.next).toBeNull();

    const ids = [...first.items, ...second.items].map((i) => i.id);
    expect(new Set(ids).size).toBe(60);
    // newest first: object v60 down to v1
    expect([...first.items, ...second.items].map((i) => i.object)).toEqual(Array.from({ length: 60 }, (_, k) => `v${60 - k}`));

    await expect(page(ws, c, { cursor: "garbage" })).rejects.toMatchObject({ name: "MemoryError" });
  });

  it("MEM-21 as-of returns the fact that was true then, including a retired one", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    await fact(ws, c, "stage", "Lead", "2026-01-01T00:00:00Z", "2026-03-01T00:00:00Z", "2026-01-01T00:00:00Z");
    await fact(ws, c, "stage", "Customer", "2026-03-01T00:00:00Z", null, "2026-03-01T00:00:00Z");

    const feb = await page(ws, c, { asOf: "2026-02-01T00:00:00.000Z" });
    expect(feb.items.map((i) => i.object)).toEqual(["Lead"]);
    const apr = await page(ws, c, { asOf: "2026-04-01T00:00:00.000Z" });
    expect(apr.items.map((i) => i.object)).toEqual(["Customer"]);
    // valid_to is exclusive: exactly at the switch only Customer holds
    const edge = await page(ws, c, { asOf: "2026-03-01T00:00:00.000Z" });
    expect(edge.items.map((i) => i.object)).toEqual(["Customer"]);
    const before = await page(ws, c, { asOf: "2025-12-31T23:59:59.999Z" });
    expect(before.items).toEqual([]);
  });

  it("MEM-22 a record of another workspace is not found and its facts never show", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const d = await contact(b);
    await fact(b, d, "stage", "Lead", "2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z", "2026-01-01T00:00:00Z");

    const error = await page(a, d).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MemoryError);
    expect((error as MemoryError).code).toBe("subject_not_found");
  });

  it("CAP-85 a fact after its mail is purged keeps its value and reports source removed", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    const evidenceFor = async (sourceId: string, quote: string) =>
      String(
        (
          await pool.query(
            `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
             values ($1, 'contacts', $2, 'email', 'v', 'message', $3, $4, 'test-model', 'extract', 0.8) returning id`,
            [ws, randomUUID(), sourceId, quote],
          )
        ).rows[0].id,
      );
    const evA = await evidenceFor("a@x.test:msg1", "quote from a");
    const evB = await evidenceFor("b@x.test:msg2", "quote from b");
    const at = "2026-03-01T00:00:00Z";
    await fact(ws, c, "job title", "Buyer", at, null, at, "ai", evA);
    await fact(ws, c, "company size", "50", at, null, at, "ai", evB);
    await fact(ws, c, "nickname", "Ada", at, null, at);
    const factRows = async () =>
      (await pool.query("select id, recorded_at, retired_at, valid_to from facts where workspace_id = $1 order by id", [ws])).rows;
    const before = await factRows();
    const modelBefore = (await page(ws, c)).items.find((i) => i.predicate === "job title");

    await withWorkspace(pool, ws, (client) => removeQuotesForSources(client, ["a@x.test:msg1"]), { kind: "system", id: null });
    const result = await page(ws, c);

    const byPredicate = (p: string) => result.items.find((i) => i.predicate === p);
    expect(byPredicate("job title")).toMatchObject({ object: "Buyer", quote: null, sourceRemoved: true, confidence: 0.8, model: "test-model" });
    expect(byPredicate("job title")?.validFrom).toBe(modelBefore?.validFrom);
    expect(byPredicate("job title")?.retiredAt).toBe(modelBefore?.retiredAt);
    expect(byPredicate("company size")).toMatchObject({ object: "50", quote: "quote from b", sourceRemoved: false });
    expect(byPredicate("nickname")).toBeDefined();
    expect(byPredicate("nickname")).not.toHaveProperty("sourceRemoved");
    expect(await factRows()).toEqual(before);
  });

  it("MEM-22 no tenant set sees nothing", async () => {
    const ws = await newWorkspace();
    const c = await contact(ws);
    await fact(ws, c, "stage", "Lead", "2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z", "2026-01-01T00:00:00Z");

    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local role mycrm_app");
      const rows = (await client.query("select id from facts where subject_id = $1", [c])).rows;
      expect(rows).toEqual([]);
    } finally {
      await client.query("rollback").catch(() => undefined);
      client.release();
    }
  });
});
