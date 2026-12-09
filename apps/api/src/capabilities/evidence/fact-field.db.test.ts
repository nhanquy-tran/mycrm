import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { withWorkspace } from "../workspaces";
import { evidenceTx, pgEvidenceStore, type EvidenceInput } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("evidence fact fields (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });
  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });

  const evidence = (recordId: string, field: string, value: string): EvidenceInput => ({
    recordTable: "contacts",
    recordId,
    field,
    value,
    sourceType: "message",
    sourceId: "m1",
    quote: value,
    model: "fake-small",
    task: "memory.extract",
    confidence: 0.9,
  });

  it("EVD-71 a snake_case or unknown field is rejected and a listed field is accepted", async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Evidence')", [ws]);
    const r = String((await pool.query("insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id", [ws])).rows[0].id);
    const person = { kind: "person", id: randomUUID() } as const;
    await pool.query("insert into users (id, email) values ($1, $2)", [person.id, `${person.id}@t.test`]);
    onTestFinished(async () => {
      await pool.query("delete from users where id = $1", [person.id]);
    });
    const edit = (field: string) => ({ recordTable: "contacts", recordId: r, field, value: "Ada" });
    const store = pgEvidenceStore(pool);
    const count = async (table: string) => Number((await pool.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [ws])).rows[0].n);
    const before = { values: await count("field_values"), edits: await count("person_edits"), audit: await count("audit_events") };

    const connect = vi.spyOn(pool, "connect");
    const poolQuery = vi.spyOn(pool, "query");
    for (const field of ["first_name", "nickname"]) {
      for (const call of [store.insertValue(ws, evidence(r, field, "Ada")), store.recordPersonEdit(ws, edit(field), person)]) {
        const err = await call.then(
          () => null,
          (e: unknown) => e as Error,
        );
        expect(err, field).not.toBeNull();
        expect(err?.message).toContain("contacts");
        expect(err?.message).toContain(field);
      }
    }
    expect(connect).not.toHaveBeenCalled();
    expect(poolQuery).not.toHaveBeenCalled();
    connect.mockRestore();
    poolQuery.mockRestore();
    expect(await count("field_values")).toBe(before.values);
    expect(await count("person_edits")).toBe(before.edits);
    expect(await count("audit_events")).toBe(before.audit);

    await store.insertValue(ws, evidence(r, "firstName", "Ada"));
    await store.recordPersonEdit(ws, edit("firstName"), person);
    // one row each: field_values before + 1, person_edits before + 1
    expect(await count("field_values")).toBe(before.values + 1);
    expect(await count("person_edits")).toBe(before.edits + 1);
  });

  it("EVD-71 a fact field is accepted by insertValue and findValue only and malformed ones are rejected", async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Evidence')", [ws]);
    const r = String((await pool.query("insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id", [ws])).rows[0].id);
    const query = { recordTable: "contacts", recordId: r, sourceId: "m1" };

    const named = async (p: Promise<unknown>, field: string) => {
      const err = await p.then(
        () => null,
        (e: unknown) => e as Error,
      );
      expect(err, field).not.toBeNull();
      expect(err?.message).toContain("contacts");
      expect(err?.message).toContain(field);
    };

    await withWorkspace(pool, ws, async (client) => {
      const tx = evidenceTx(client);
      const stored = await tx.insertValue(ws, evidence(r, "fact:job title", "Buyer"));
      expect(stored).toMatchObject({ field: "fact:job title", value: "Buyer", recordId: r });

      const spy = vi.spyOn(client, "query");
      for (const field of ["fact:", "fact:Job Title", `fact:${"p".repeat(61)}`]) {
        spy.mockClear();
        await named(tx.insertValue(ws, evidence(r, field, "Buyer")), field);
        expect(spy).not.toHaveBeenCalled();
      }
      spy.mockRestore();

      expect(await tx.findValue(ws, { ...query, field: "fact:job title", value: "Buyer" })).toMatchObject({ id: stored.id });
      expect(await tx.findValue(ws, { ...query, field: "fact:job title", value: "CEO" })).toBeNull();
    }, { kind: "system", id: null });

    const store = pgEvidenceStore(pool);
    const connect = vi.spyOn(pool, "connect");
    const poolQuery = vi.spyOn(pool, "query");
    const field = "fact:job title";
    await named(store.recordValue(ws, evidence(r, field, "Buyer")), field);
    await named(store.recordPersonEdit(ws, { recordTable: "contacts", recordId: r, field, value: "x" }, { kind: "person", id: randomUUID() }), field);
    await named(store.getWinningValue(ws, { recordTable: "contacts", recordId: r, field }), field);
    await named(store.listValues(ws, { recordTable: "contacts", recordId: r, field }), field);
    expect(connect).not.toHaveBeenCalled();
    expect(poolQuery).not.toHaveBeenCalled();
    connect.mockRestore();
    poolQuery.mockRestore();

    const count = async (table: string) => Number((await pool.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [ws])).rows[0].n);
    expect(await count("field_values")).toBe(1);
    expect(await count("review_items")).toBe(0);
    expect(await count("person_edits")).toBe(0);
  });
});
