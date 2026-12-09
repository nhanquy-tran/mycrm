import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { applyAiValue, NotAdmittedError } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const system = { kind: "system", id: null } as const;

type Query = (sql: unknown, ...rest: unknown[]) => Promise<unknown>;

// a pool whose clients reject any query whose text matches `fail`
const failingPool = (pool: pg.Pool, fail: RegExp): pg.Pool => {
  const wrapped = {
    query: pool.query.bind(pool),
    connect: async () => {
      const client = await pool.connect();
      return new Proxy(client, {
        get(target, prop) {
          if (prop === "query") {
            return (sql: unknown, ...rest: unknown[]) =>
              typeof sql === "string" && fail.test(sql)
                ? Promise.reject(new Error("forced failure"))
                : (target.query.bind(target) as Query)(sql, ...rest);
          }
          const v: unknown = Reflect.get(target, prop);
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
    },
  };
  return wrapped as unknown as pg.Pool;
};

describe.skipIf(!enabled)("applyAiValue admission (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Admission')", [ws]);
    return ws;
  };
  const seedContact = async (ws: string) =>
    String(((await pool.query("insert into contacts (workspace_id, first_name) values ($1, 'Ada') returning id", [ws])).rows[0] as { id: string }).id);
  const setLevel = (ws: string, level: string) =>
    pool.query(
      `insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'internal_write', $2)
       on conflict (workspace_id, action_class) do update set level = excluded.level`,
      [ws, level],
    );
  const ai = (recordId: string, value = "Head of Sales") => ({
    recordTable: "contacts",
    recordId,
    field: "title",
    value,
    sourceType: "message",
    sourceId: "m-1",
    quote: value,
    model: "test-model",
    task: "extract",
    confidence: 0.8,
  });
  const count = async (sql: string, params: unknown[]) => Number(((await pool.query(sql, params)).rows[0] as { n: string }).n);
  const evidenceCount = (ws: string) => count("select count(*) as n from field_values where workspace_id = $1", [ws]);
  const auditCount = (ws: string) => count("select count(*) as n from audit_events where workspace_id = $1", [ws]);
  const title = async (id: string) => ((await pool.query("select title from contacts where id = $1", [id])).rows[0] as { title: string | null }).title;

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });

  it("DEC-20 the default level lets an AI value through", async () => {
    const ws = await newWorkspace();
    const contact = await seedContact(ws);

    const result = await applyAiValue(pool, ws, ai(contact), {});

    expect(result).toEqual({ applied: true });
    expect(await evidenceCount(ws)).toBe(1);
    expect(await title(contact)).toBe("Head of Sales");
  });

  it("DEC-20 a passed admitted marker cannot bypass admission", async () => {
    const ws = await newWorkspace();
    const contact = await seedContact(ws);
    await setLevel(ws, "off");
    const evidenceBefore = await evidenceCount(ws);
    const auditBefore = await auditCount(ws);
    const options = { admitted: true } as unknown as Parameters<typeof applyAiValue>[3];

    await expect(applyAiValue(pool, ws, ai(contact), options)).rejects.toBeInstanceOf(NotAdmittedError);

    expect(await evidenceCount(ws)).toBe(evidenceBefore);
    expect(await auditCount(ws)).toBe(auditBefore);
    expect(await title(contact)).toBeNull();
  });

  it("DEC-21 off and suggest both hold the write", async () => {
    const ws = await newWorkspace();
    const contact = await seedContact(ws);
    const results: unknown[] = [];

    for (const level of ["off", "suggest"]) {
      await setLevel(ws, level);
      const evidenceBefore = await evidenceCount(ws);
      const auditBefore = await auditCount(ws);
      results.push(await applyAiValue(pool, ws, ai(contact), {}).catch((e: unknown) => e));
      expect(await evidenceCount(ws)).toBe(evidenceBefore);
      expect(await auditCount(ws)).toBe(auditBefore);
      expect(await title(contact)).toBeNull();
    }

    expect(results.every((r) => r instanceof NotAdmittedError)).toBe(true);
    expect(results.map((r) => (r as NotAdmittedError).reason)).toEqual(["level_off", "level_suggest"]);
    expect(results.map((r) => (r as NotAdmittedError).message)).toEqual(["level_off", "level_suggest"]);
  });

  it("DEC-22 a failing admission read writes nothing", async () => {
    const ws = await newWorkspace();
    const contact = await seedContact(ws);
    const failing = failingPool(pool, /autonomy_settings/i);

    await expect(applyAiValue(failing, ws, ai(contact), {})).rejects.toBeInstanceOf(NotAdmittedError);

    expect(await evidenceCount(ws)).toBe(0);
    expect(await title(contact)).toBeNull();
  });

  it("DEC-22 a caller client of another workspace is refused", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const contact = await seedContact(a);
    const auditBefore = await auditCount(a);

    const outcome = await withWorkspace(pool, b, (client) => applyAiValue(pool, a, ai(contact), { client }).catch((e: unknown) => e), system);

    expect(outcome).toBeInstanceOf(NotAdmittedError);
    expect((outcome as NotAdmittedError).reason).toBe("workspace_mismatch");
    expect(await evidenceCount(a)).toBe(0);
    expect(await auditCount(a)).toBe(auditBefore);
    expect(await title(contact)).toBeNull();
  });
});
