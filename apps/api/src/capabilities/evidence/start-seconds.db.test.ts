import { randomUUID } from "node:crypto";
import { databaseEnabled, useDatabase } from "@mycrm/db/testing";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { pgEvidenceStore } from "./store";

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

describe.skipIf(!databaseEnabled)("transcript quote start second (database)", () => {
  const { pool, newWorkspace, addMember } = useDatabase({ workspaceName: "Start seconds" });

  it("MTG-37 a transcript quote returns its start second and old rows return null", async () => {
    const ws = await newWorkspace();
    const user = await addMember(ws, "member");
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    const cookie = made.cookie.split(";")[0] ?? "";

    const recordId = randomUUID();
    const store = pgEvidenceStore(pool);
    const base = {
      recordTable: "contacts",
      recordId,
      value: "CTO",
      quote: "we hired a CTO",
      model: "test-model",
      task: "extract",
      confidence: 0.9,
    };
    await store.insertValue(ws, { ...base, field: "title", sourceType: "transcript", sourceId: randomUUID(), startSeconds: 754 });
    // an older row written without the column
    await pool.query(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'email', 'a@x.test', 'message', 'a@x.test:m1', 'mail quote', 'test-model', 'extract', 0.9)`,
      [ws, recordId],
    );

    const app = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    const value = async (field: string) => {
      const res = await app.request(`/evidence/value?recordTable=contacts&recordId=${recordId}&field=${field}`, { headers: { cookie } });
      expect(res.status).toBe(200);
      return ((await res.json()) as { value: Record<string, unknown> }).value;
    };
    const history = async (field: string) => {
      const res = await app.request(`/records/contacts/${recordId}/fields/${field}/history`, { headers: { cookie } });
      expect(res.status).toBe(200);
      return ((await res.json()) as { items: Record<string, unknown>[] }).items;
    };

    expect((await value("title")).startSeconds).toBe(754);
    expect((await value("email")).startSeconds).toBeNull();
    expect((await history("title")).find((e) => e.kind === "ai")?.startSeconds).toBe(754);
    expect((await history("email")).find((e) => e.kind === "ai")?.startSeconds).toBeNull();

    const before = Number((await pool.query("select count(*)::int as n from field_values where workspace_id = $1", [ws])).rows[0]?.n);
    const failure = await store
      .insertValue(ws, { ...base, field: "phone", sourceType: "transcript", sourceId: randomUUID(), startSeconds: -1 })
      .then(() => undefined, (e: unknown) => (e as { code?: string }).code);
    expect(failure).toBe("23514");
    const after = Number((await pool.query("select count(*)::int as n from field_values where workspace_id = $1", [ws])).rows[0]?.n);
    expect(after).toBe(before);
  });
});
