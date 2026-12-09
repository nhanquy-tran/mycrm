import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { evidenceTx } from "../evidence";
import { recordsWriter } from "../records";
import { withWorkspace } from "../workspaces";

const mocked = vi.hoisted(() => ({ fail: false }));

vi.mock("./index", async (importOriginal) => {
  const real = await importOriginal<typeof import("./index")>();
  return {
    ...real,
    moveCustomValues: (...args: Parameters<typeof real.moveCustomValues>) => {
      if (mocked.fail) return Promise.reject(new Error("forced moveCustomValues failure"));
      return real.moveCustomValues(...args);
    },
  };
});

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("custom values on contact merge (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    mocked.fail = false;
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  it("CUS-08 a contact merge keeps the kept value and moves the others with their lock", async () => {
    const ws = randomUUID();
    const member = randomUUID();
    workspaces.push(ws);
    users.push(member);
    await pool.query("insert into workspaces (id, name) values ($1, 'Custom merge')", [ws]);
    await pool.query("insert into users (id, email) values ($1, $2)", [member, `${member}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, member]);

    const contact = async (name: string) =>
      String((await pool.query("insert into contacts (workspace_id, first_name) values ($1, $2) returning id", [ws, name])).rows[0].id);
    const def = async (key: string) =>
      String(
        (
          await pool.query(
            "insert into custom_field_definitions (workspace_id, object, key, label, type, choices) values ($1, 'contacts', $2, $2, $3, $4) returning id",
            [ws, key, key === "plan" ? "choice" : "number", key === "plan" ? ["basic", "pro"] : null],
          )
        ).rows[0].id,
      );
    const set = (definitionId: string, recordId: string, value: string) =>
      pool.query(
        "insert into custom_field_values (workspace_id, definition_id, record_id, value, updated_by) values ($1, $2, $3, $4, $5)",
        [ws, definitionId, recordId, value, member],
      );
    const values = async (recordId: string) =>
      Object.fromEntries(
        (
          await pool.query(
            `select d.key, v.value from custom_field_values v join custom_field_definitions d on d.id = v.definition_id
             where v.workspace_id = $1 and v.record_id = $2`,
            [ws, recordId],
          )
        ).rows.map((r: { key: string; value: string }) => [r.key, r.value]),
      );
    const exists = async (id: string) => (await pool.query("select 1 from contacts where id = $1", [id])).rowCount === 1;

    const plan = await def("plan");
    const seats = await def("seats");
    const keep = await contact("Keeper");
    const drop = await contact("Dropped");
    await set(plan, keep, "pro");
    await set(plan, drop, "basic");
    await set(seats, drop, "12");

    await withWorkspace(pool, ws, (c) => recordsWriter(c).mergeContacts(keep, drop), { kind: "person", id: member });

    expect(await values(keep)).toEqual({ plan: "pro", seats: "12" });
    const named = await pool.query("select 1 from custom_field_values where workspace_id = $1 and record_id = $2", [ws, drop]);
    expect(named.rowCount).toBe(0);
    expect(await exists(drop)).toBe(false);
    const winner = await withWorkspace(pool, ws, (c) =>
      evidenceTx(c).getWinningValue(ws, { recordTable: "contacts", recordId: keep, field: "custom.seats" }),
    );
    expect(winner).toMatchObject({ value: "12", source: "person", editedBy: member });

    const keep2 = await contact("Keeper two");
    const drop2 = await contact("Dropped two");
    await set(plan, keep2, "pro");
    await set(seats, drop2, "3");
    mocked.fail = true;
    try {
      await expect(
        withWorkspace(pool, ws, (c) => recordsWriter(c).mergeContacts(keep2, drop2), { kind: "person", id: member }),
      ).rejects.toThrow();
    } finally {
      mocked.fail = false;
    }
    expect(await exists(keep2)).toBe(true);
    expect(await exists(drop2)).toBe(true);
    expect(await values(keep2)).toEqual({ plan: "pro" });
    expect(await values(drop2)).toEqual({ seats: "3" });
  });
});
