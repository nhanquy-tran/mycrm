import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { retrieve } from "./retrieve";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("ask retrieve (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Ask retrieve tests')", [ws]);
    const contact = (
      await pool.query<{ id: string }>("insert into contacts (workspace_id, first_name) values ($1, 'Pat') returning id", [ws])
    ).rows[0]?.id as string;
    return { ws, contact };
  };

  const addNote = async (ws: string, contact: string, body: string) =>
    (
      await pool.query<{ id: string }>("insert into notes (workspace_id, body, contact_id) values ($1, $2, $3) returning id", [
        ws,
        body,
        contact,
      ])
    ).rows[0]?.id as string;

  // each active fact needs its own subject: one active fact per subject and predicate
  const addFact = async (ws: string, predicate: string, object: string, retired = false) =>
    (
      await pool.query<{ id: string }>(
        `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, valid_to, retired_at, source)
         values ($1, 'contacts', $2, $3, $4, now() - interval '30 days', $5, $5, 'person') returning id`,
        [ws, randomUUID(), predicate, object, retired ? new Date() : null],
      )
    ).rows[0]?.id as string;

  const addMail = async (ws: string, sender: string, subject: string, snippet: string, held = false) =>
    (
      await pool.query<{ id: string }>(
        `insert into capture_items (workspace_id, source_id, sender, subject, snippet, status, kind, sender_verdict, thread_verdict, released_at)
         values ($1, $2, $3, $4, $5, $6, $7, 'allow', 'allow', $8) returning id`,
        [ws, randomUUID(), sender, subject, snippet, held ? "held" : "released", held ? null : "business", held ? null : new Date()],
      )
    ).rows[0]?.id as string;

  const ask = (ws: string, question: string) => withWorkspace(pool, ws, (client) => retrieve(client, question));

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });

  it("ASK-01 each source kind is found and held, excluded and retired items are not", async () => {
    const { ws, contact } = await newWorkspace();
    const note = await addNote(ws, contact, "The renewal is due in March");
    const fact = await addFact(ws, "renewal month", "March");
    const mail = await addMail(ws, "Pat <pat@client.test>", "Renewal terms", "please confirm the renewal");

    await addMail(ws, "held@client.test", "Held renewal", "held renewal text", true);
    await addFact(ws, "renewal old", "January", true);
    await addMail(ws, "Sam <sam@spam.test>", "Spam renewal", "excluded renewal text");
    await pool.query("insert into capture_exclusions (workspace_id, kind, value) values ($1, 'domain', 'spam.test')", [ws]);

    const hits = await ask(ws, "when is the renewal?");

    expect(hits.map((h) => h.id).sort()).toEqual([note, fact, mail].sort());
    expect(hits.map((h) => h.kind).sort()).toEqual(["fact", "mail", "note"]);
  });

  it("ASK-01 each search returns at most 8 and retrieval at most 12", async () => {
    const { ws, contact } = await newWorkspace();
    for (let i = 0; i < 10; i++) {
      await addNote(ws, contact, `renewal note number ${i}`);
      await addFact(ws, `renewal fact ${i}`, "March");
      await addMail(ws, `p${i}@client.test`, `renewal mail ${i}`, "renewal");
    }

    const hits = await ask(ws, "renewal");

    // 3 sources x at most 8 = 24 candidates, the best 12 are kept
    expect(hits).toHaveLength(12);
    for (const kind of ["note", "fact", "mail"] as const) {
      expect(hits.filter((h) => h.kind === kind).length).toBeLessThanOrEqual(8);
    }
    for (let i = 1; i < hits.length; i++) {
      expect((hits[i - 1]?.rank ?? 0) >= (hits[i]?.rank ?? 0)).toBe(true);
    }
  });

  it("ASK-02 another workspace's rows are invisible", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const note = await addNote(b.ws, b.contact, "The zebrafish renewal is due");

    expect(await ask(a.ws, "zebrafish")).toEqual([]);
    expect(await withAppRole(pool, (client) => retrieve(client, "zebrafish"))).toEqual([]);
    expect((await ask(b.ws, "zebrafish")).map((h) => h.id)).toEqual([note]);
  });
});
