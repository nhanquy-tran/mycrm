import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { ExtractionUnavailableError, extractMailFacts, pgMemoryStore, registerFactHandler, type ExtractInput } from "./index";
import { enabled, fact, makeAi, makeProvider, output, useMemoryDb } from "./extract-kit.test";

const DAY = 86_400_000;

describe.skipIf(!enabled)("memory extract (database)", () => {
  const kit = useMemoryDb();

  const input = (ws: string, contactId: string, over: Partial<ExtractInput> = {}): ExtractInput => ({
    workspaceId: ws,
    itemId: randomUUID(),
    contactId,
    sourceId: `msg-${randomUUID()}`,
    subject: "Hello",
    snippet: "I am the Buyer here. Our budget is 5000 EUR.",
    receivedAt: new Date(Date.now() - 3 * DAY),
    ...over,
  });

  it("MEM-12 a valid output stores active facts with evidence and the mail's time", async () => {
    const ws = await kit.newWorkspace();
    const c = await kit.contact(ws);
    const received = new Date(Date.now() - 3 * DAY);
    const item = input(ws, c, { receivedAt: received });
    const ai = makeAi(makeProvider(() => output(fact("job title", "Buyer", "the Buyer"), fact("budget", "5000 EUR", "5000 EUR"))));
    const auditBefore = await kit.count("audit_events", ws, "table_name in ('facts', 'field_values') and operation = 'insert'");

    await extractMailFacts(kit.pool(), ai, item);

    const active = await kit.activeFacts(ws, c);
    expect(active.map((f) => [f.predicate, f.object, f.source])).toEqual([
      ["budget", "5000 EUR", "ai"],
      ["job title", "Buyer", "ai"],
    ]);
    for (const f of active) {
      expect(new Date(String(f.valid_from)).getTime()).toBe(received.getTime()); // valid_from = received_at, three days ago
      const ev = (await kit.rows("select *, confidence::float8 as conf from field_values where id = $1", [f.evidence_id]))[0];
      expect(ev).toMatchObject({
        record_table: "contacts",
        record_id: c,
        field: `fact:${String(f.predicate)}`,
        value: f.object,
        source_type: "message",
        source_id: item.sourceId,
        model: "fake-small",
        task: "memory.extract",
        conf: 0.9,
      });
    }
    expect((await kit.rows("select quote from field_values where field = 'fact:budget' and workspace_id = $1", [ws]))[0]?.quote).toBe("5000 EUR");
    // two facts and two evidence rows
    expect(await kit.count("audit_events", ws, "table_name in ('facts', 'field_values') and operation = 'insert'")).toBe(auditBefore + 4);

    // a mail dated in the future is clamped to now
    const c2 = await kit.contact(ws);
    await extractMailFacts(kit.pool(), ai, input(ws, c2, { receivedAt: new Date(Date.now() + 3_600_000) }));
    for (const f of await kit.activeFacts(ws, c2)) expect(new Date(String(f.valid_from)).getTime()).toBeLessThanOrEqual(Date.now());
    expect((await kit.activeFacts(ws, c2)).length).toBe(2);
  });

  it("MEM-13 weak, unquoted and malformed outputs are dropped", async () => {
    const ws = await kit.newWorkspace();
    const c = await kit.contact(ws);
    const lines: string[] = [];
    const replies = [
      output(
        fact("weak", "x", "Buyer", 0.5),
        fact("unquoted", "x", "this is not in the mail"),
        fact("p".repeat(61), "x", "Buyer"),
        fact(" Title ", "Buyer", "BUYER"), // case-insensitive quote, predicate trimmed and lower-cased
        fact("title", "Owner", "Buyer"),
      ),
      "not json {",
    ];
    const provider = makeProvider((n) => replies[n - 1] ?? "");
    const ai = makeAi(provider);

    const first = await extractMailFacts(kit.pool(), ai, input(ws, c), { report: (l) => lines.push(l) });
    expect(first.status).toBe("done");
    expect((await kit.activeFacts(ws, c)).map((f) => [f.predicate, f.object])).toEqual([["title", "Buyer"]]);
    expect(await kit.count("field_values", ws)).toBe(1);

    const factsBefore = await kit.count("facts", ws);
    const evidenceBefore = await kit.count("field_values", ws);
    const item = input(ws, c, { snippet: "Mail text that must not leak: secret-quote" });
    const second = await extractMailFacts(kit.pool(), ai, item, { report: (l) => lines.push(l) });
    expect(second).toEqual({ status: "skipped", code: "invalid_output" });
    expect(await kit.count("facts", ws)).toBe(factsBefore);
    expect(await kit.count("field_values", ws)).toBe(evidenceBefore);
    const skipped = lines.filter((l) => l.includes("extract skipped"));
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toContain("invalid_output");
    expect(skipped[0]).toContain(ws);
    expect(skipped[0]).toContain(item.itemId);
    for (const l of lines) expect(l).not.toContain("secret-quote");
  });

  it("MEM-14 person fact kept, same object unchanged, older mail skipped", async () => {
    const ws = await kit.newWorkspace();
    const c = await kit.contact(ws);
    const store = pgMemoryStore(kit.pool());
    const person = { kind: "person" as const, id: randomUUID() };
    const owner = await store.assertFact(ws, { subjectType: "contacts", subjectId: c, predicate: "title", object: "Owner", source: "person" }, person);
    const ev = String(
      (
        await kit.pool().query(
          `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
           values ($1, 'contacts', $2, 'fact:stage', 'Lead', 'message', 'old', 'Lead', 'fake-small', 'memory.extract', 0.9) returning id`,
          [ws, c],
        )
      ).rows[0].id,
    );
    const lead = await store.assertFact(
      ws,
      { subjectType: "contacts", subjectId: c, predicate: "stage", object: "Lead", source: "ai", evidenceId: ev, validFrom: new Date(Date.now() - DAY) },
      { kind: "system", id: null },
    );
    const replies = [output(fact("title", "CEO", "CEO"), fact("stage", "Lead", "Lead")), output(fact("stage", "Customer", "Customer"))];
    const ai = makeAi(makeProvider((n) => replies[n - 1] ?? ""));
    const snippet = "Our CEO says we are a Lead and want to be a Customer";
    const lastWeek = new Date(Date.now() - 7 * DAY);

    await extractMailFacts(kit.pool(), ai, input(ws, c, { snippet, receivedAt: lastWeek }));
    await extractMailFacts(kit.pool(), ai, input(ws, c, { snippet, receivedAt: lastWeek }));

    const active = await kit.activeFacts(ws, c);
    expect(active.find((f) => f.predicate === "title")).toMatchObject({ id: owner.fact.id, object: "Owner", source: "person" });
    expect(active.find((f) => f.predicate === "stage")).toMatchObject({ id: lead.fact.id, object: "Lead" });
    expect(await kit.count("facts", ws, "object = 'Customer' or object = 'CEO'")).toBe(0);
    expect(active).toHaveLength(2);
  });

  describe("MEM-17", () => {
    beforeAll(() => registerFactHandler());
    const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

    it("MEM-17 off writes nothing, suggest stores one proposal, the default stores facts", async () => {
      const [a, b, c] = [await kit.newWorkspace(), await kit.newWorkspace(), await kit.newWorkspace()];
      await kit.pool().query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'internal_write', 'off')", [a]);
      await kit.pool().query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'internal_write', 'suggest')", [b]);
      const user = randomUUID();
      await kit.pool().query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
      await kit.pool().query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [b, user]);

      const run = async (ws: string) => {
        const provider = makeProvider(() => output(fact("job title", "Buyer", "the Buyer"), fact("budget", "5000 EUR", "5000 EUR")));
        const contactId = await kit.contact(ws);
        const item = input(ws, contactId);
        return { provider, contactId, item, ai: makeAi(provider) };
      };

      {
        const lines: string[] = [];
        const ra = await run(a);
        const outA = await extractMailFacts(kit.pool(), ra.ai, ra.item, { report: (l) => lines.push(l) });
        expect(outA.status).toBe("skipped");
        expect(ra.provider.requests).toHaveLength(0);
        expect(await kit.count("facts", a)).toBe(0);
        expect(await kit.count("field_values", a)).toBe(0);
        expect(await kit.count("proposals", a)).toBe(0);
        expect(lines.filter((l) => l.includes("extract skipped") && l.includes("not_admitted"))).toHaveLength(1);

        const rb = await run(b);
        await extractMailFacts(kit.pool(), rb.ai, rb.item);
        await extractMailFacts(kit.pool(), rb.ai, rb.item);
        const proposals = await kit.rows("select id, action_class, status, summary, evidence_quote, source_id from proposals where workspace_id = $1", [b]);
        expect(proposals).toHaveLength(1);
        const p = proposals[0];
        expect(p).toMatchObject({ action_class: "internal_write", status: "pending", source_id: rb.item.sourceId });
        expect(String(p?.summary)).not.toMatch(/Buyer|5000|budget|Hello/i);
        expect(String(p?.evidence_quote).trim().length).toBeGreaterThan(0);
        expect((rb.item.snippet ?? "").toLowerCase()).toContain(String(p?.evidence_quote).trim().toLowerCase());
        expect(await kit.count("facts", b)).toBe(0);
        expect(await kit.count("field_values", b)).toBe(0);

        const rc = await run(c);
        await extractMailFacts(kit.pool(), rc.ai, rc.item);
        expect((await kit.activeFacts(c, rc.contactId)).map((f) => f.predicate)).toEqual(["budget", "job title"]);
        expect(await kit.count("proposals", c)).toBe(0);

        const made = await withWorkspace(kit.pool(), b, (client) => createSession(client, { userId: user, workspaceId: b }, sessionConfig));
        const session = made.cookie.split(";")[0] ?? "";
        const res = await createApp({ dbReady: async () => true, workspaces: { pool: kit.pool(), session: sessionConfig } }).request(
          `/proposals/${String(p?.id)}/approve`,
          { method: "POST", headers: { cookie: session, "content-type": "application/json" } },
        );
        expect(res.status).toBe(200);

        const after = await kit.activeFacts(b, rb.contactId);
        expect(after.map((f) => [f.predicate, f.object, f.source])).toEqual([
          ["budget", "5000 EUR", "ai"],
          ["job title", "Buyer", "ai"],
        ]);
        const evidence = await kit.rows("select source_id from field_values where workspace_id = $1", [b]);
        expect(evidence.map((e) => e.source_id)).toEqual([rb.item.sourceId, rb.item.sourceId]);
        expect((await kit.rows("select status from proposals where id = $1", [p?.id]))[0]?.status).toBe("done");
      }
    });
  });

  it("MEM-18 the second run of the same item adds no rows and a concurrent loser retries into unchanged", async () => {
    const ws = await kit.newWorkspace();
    const c = await kit.contact(ws);
    const ai = makeAi(makeProvider(() => output(fact("job title", "Buyer", "the Buyer"), fact("budget", "5000 EUR", "5000 EUR"))));
    const first = input(ws, c);

    await extractMailFacts(kit.pool(), ai, first);
    const before = { f: await kit.count("facts", ws), e: await kit.count("field_values", ws) };
    const again = await extractMailFacts(kit.pool(), ai, first);
    expect(again.status === "done" && again.facts.map((f) => f.outcome)).toEqual(["unchanged", "unchanged"]);
    expect({ f: await kit.count("facts", ws), e: await kit.count("field_values", ws) }).toEqual(before);

    const c3 = await kit.contact(ws);
    const third = input(ws, c3);
    const settled = await Promise.allSettled([extractMailFacts(kit.pool(), ai, third), extractMailFacts(kit.pool(), ai, third)]);
    expect(settled.some((s) => s.status === "fulfilled")).toBe(true);
    for (const s of settled) if (s.status === "rejected") expect(s.reason).toBeInstanceOf(ExtractionUnavailableError);
    // a run that failed is retried and finds the winner's rows
    const rerun = await extractMailFacts(kit.pool(), ai, third);
    expect(rerun.status === "done" && rerun.facts.map((f) => f.outcome)).toEqual(["unchanged", "unchanged"]);
    expect(await kit.activeFacts(ws, c3)).toHaveLength(2);
    expect(await kit.count("field_values", ws, `record_id = '${c3}' and field = 'fact:budget'`)).toBe(1);
    expect(await kit.count("field_values", ws, `record_id = '${c3}' and field = 'fact:job title'`)).toBe(1);
  });
});
