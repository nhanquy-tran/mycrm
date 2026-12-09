import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { extractMailFacts, pgMemoryStore } from "./index";
import { enabled, fact, makeAi, makeProvider, output, useMemoryDb } from "./extract-kit.test";

const DAY = 86_400_000;

describe.skipIf(!enabled)("memory extract after a person retire (database)", () => {
  const kit = useMemoryDb();

  it("MEM-75 a mail that restates a retired fact leaves no trace of it", async () => {
    const ws = await kit.newWorkspace();
    const c = await kit.contact(ws);
    const ev = String(
      (
        await kit.rows(
          `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
           values ($1, 'contacts', $2, 'email', 'v', 'message', 'old', 'q', 'test-model', 'extract', 0.8) returning id`,
          [ws, c],
        )
      )[0]?.id,
    );
    const seeded = String(
      (
        await kit.rows(
          `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, source, evidence_id)
           values ($1, 'contacts', $2, 'stage', 'Lead', now() - interval '10 days', 'ai', $3) returning id`,
          [ws, c, ev],
        )
      )[0]?.id,
    );
    // the member retires it now, after the mail's received time (three days ago)
    await pgMemoryStore(kit.pool()).retireFact(ws, seeded, { kind: "person", id: randomUUID() });
    const factsBefore = await kit.count("facts", ws);
    const evidenceBefore = await kit.count("field_values", ws);

    const ai = makeAi(makeProvider(() => output(fact("stage", "Lead", "Lead"), fact("city", "Oslo", "Oslo"))));
    const res = await extractMailFacts(kit.pool(), ai, {
      workspaceId: ws,
      itemId: randomUUID(),
      contactId: c,
      sourceId: `msg-${randomUUID()}`,
      subject: "Hello",
      snippet: "We are a Lead based in Oslo.",
      receivedAt: new Date(Date.now() - 3 * DAY),
    });

    expect(res.status).toBe("done");
    expect((res as unknown as { skippedRetired?: number }).skippedRetired).toBe(1);
    const active = await kit.activeFacts(ws, c);
    expect(active.map((f) => [f.predicate, f.object, f.source])).toEqual([["city", "Oslo", "ai"]]);
    expect(await kit.count("field_values", ws, "field = 'fact:city'")).toBe(1);
    expect(await kit.count("field_values", ws, "field = 'fact:stage'")).toBe(0);
    expect(await kit.count("facts", ws, "predicate = 'stage'")).toBe(1);
    // one new fact (city) and one new evidence row (city)
    expect(await kit.count("facts", ws)).toBe(factsBefore + 1);
    expect(await kit.count("field_values", ws)).toBe(evidenceBefore + 1);
  });
});
