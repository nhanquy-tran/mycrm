import { randomUUID } from "node:crypto";
import { createAiRouter, createEgressRecorder, type AiRouter, type ModelProvider } from "@mycrm/ai";
import { pgCaptureStore } from "../capture";
import { ExtractionUnavailableError } from "../memory";
import { NotAdmittedError } from "../records";
import { withWorkspace } from "../workspaces";
import { describe, expect, it } from "vitest";
import { InvalidAddressError, ItemNotFoundError, ItemNotReleasedError, resolveReleasedItem } from "./index";
import { enabled, useDatabase } from "./entity.kit.test";

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const out = (predicate: string, object: string, quote: string) => JSON.stringify({ facts: [{ predicate, object, quote, confidence: 0.9 }] });

describe.skipIf(!enabled)("captured mail facts (database)", () => {
  const kit = useDatabase();
  const rows = async (sql: string, params: unknown[] = []) => (await kit.pool().query(sql, params)).rows as Record<string, unknown>[];

  const seed = async (ws: string, over: { subject?: string | null; snippet?: string | null; sender?: string } = {}) => {
    const sourceId = `msg-${randomUUID()}`;
    const sender = over.sender ?? `Ana Lopez <ana-${randomUUID()}@acme.test>`;
    const id = String(
      (
        await kit.pool().query(
          `insert into capture_items (workspace_id, source_id, sender, subject, snippet, status, kind, sender_verdict, thread_verdict, received_at, released_at)
           values ($1, $2, $3, $4, $5, 'released', 'business', 'allow', 'allow', now() - interval '2 days', now()) returning id`,
          [ws, sourceId, sender, over.subject === undefined ? "Quote request" : over.subject, over.snippet === undefined ? "I am the Buyer at Acme" : over.snippet],
        )
      ).rows[0].id,
    );
    return { id, sourceId, sender };
  };

  type Calls = { requests: { system: string; user: string }[]; contactSeen: boolean[] };
  const makeAi = (
    reply: (req: { user: string }) => string,
    opts: { open?: boolean; egress?: boolean; onCall?: () => Promise<boolean> } = {},
  ): { ai: AiRouter; calls: Calls } => {
    const calls: Calls = { requests: [], contactSeen: [] };
    const provider: ModelProvider = {
      id: "fake",
      host: "fake.invalid",
      modelFor: (tier) => `fake-${tier}`,
      complete: async (req) => {
        calls.requests.push({ system: req.system, user: req.user });
        if (opts.onCall) calls.contactSeen.push(await opts.onCall());
        return { text: reply({ user: req.user }), model: req.model, usage, costMicroUsd: 0 };
      },
    };
    const pool = kit.pool();
    const ai = createAiRouter({
      resolveProvider: () => Promise.resolve(provider),
      budgetGate: { check: (_ws, task) => Promise.resolve(opts.open === false ? { allow: false } : { allow: true, tier: task.tier }) },
      recorders: opts.egress ? [createEgressRecorder({ inWorkspace: (ws, fn, actor) => withWorkspace(pool, ws, fn, actor) })] : [],
    });
    return { ai, calls };
  };

  it("MEM-15 the worker path resolves the contact, then extracts with the recorded provider", async () => {
    const ws = await kit.newWorkspace();
    const item = await seed(ws);
    const address = /<([^>]+)>/.exec(item.sender)?.[1] ?? "";
    const { ai, calls } = makeAi(() => out("job title", "Buyer", "the Buyer"), {
      onCall: async () => (await rows("select id from contacts where workspace_id = $1 and email = $2", [ws, address])).length === 1,
    });
    const lines: string[] = [];

    const resolved = await resolveReleasedItem(kit.pool(), { workspaceId: ws, itemId: item.id }, { ai, report: (l) => lines.push(l) });

    expect(calls.requests).toHaveLength(1);
    expect(calls.contactSeen).toEqual([true]);
    const stored = await rows("select subject_id, predicate, object, valid_from from facts where workspace_id = $1", [ws]);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ subject_id: resolved.contactId, predicate: "job title", object: "Buyer" });
    const twoDays = Date.now() - 2 * 86_400_000; // the item's received_at is two days ago
    expect(Math.abs(new Date(String(stored[0]?.valid_from)).getTime() - twoDays)).toBeLessThan(60_000);

    const empty = await seed(ws, { subject: null, snippet: null });
    await resolveReleasedItem(kit.pool(), { workspaceId: ws, itemId: empty.id }, { ai });
    expect(calls.requests).toHaveLength(1);
    expect(await rows("select id from contacts where workspace_id = $1 and email = $2", [ws, /<([^>]+)>/.exec(empty.sender)?.[1] ?? ""])).toHaveLength(1);

    const bad = await seed(ws, { sender: "not-an-address" });
    await expect(resolveReleasedItem(kit.pool(), { workspaceId: ws, itemId: bad.id }, { ai })).rejects.toBeInstanceOf(InvalidAddressError);
    expect(calls.requests).toHaveLength(1);
  });

  it("MEM-16 a provider failure keeps the item pending and a closed budget resolves it without facts", { timeout: 30_000 }, async () => {
    const isPermanent = (err: unknown) => err instanceof InvalidAddressError || err instanceof ItemNotFoundError || err instanceof ItemNotReleasedError;
    const isHeld = (err: unknown) => err instanceof NotAdmittedError;
    const state = async (ws: string, sourceId: string) => (await rows("select resolve_state, resolve_error from capture_items where workspace_id = $1 and source_id = $2", [ws, sourceId]))[0];
    const written = async (ws: string) => ({ f: await kit.count("facts", ws), e: await kit.count("field_values", ws, "field like 'fact:%'") });
    const run = async (ws: string, ai: AiRouter, item: { sourceId: string }, lines: string[] = []) => {
      const store = pgCaptureStore(kit.pool(), ai, {
        resolver: async (workspaceId, itemId) => void (await resolveReleasedItem(kit.pool(), { workspaceId, itemId }, { ai, report: (l) => lines.push(l) })),
        isPermanent,
        isHeld,
        backoffMs: [0, 0],
      });
      await store.resolveItem(ws, item.sourceId);
    };

    // provider failure
    const ws1 = await kit.newWorkspace();
    const snippet = "private-mail-text I am the Buyer";
    const failing = await seed(ws1, { snippet });
    const broken = makeAi(() => {
      throw new Error("provider down");
    });
    await expect(resolveReleasedItem(kit.pool(), { workspaceId: ws1, itemId: failing.id }, { ai: broken.ai })).rejects.toSatisfy(
      (e: unknown) => e instanceof ExtractionUnavailableError && !e.message.includes("private-mail-text"),
    );
    await run(ws1, broken.ai, failing);
    expect(await written(ws1)).toEqual({ f: 0, e: 0 });
    expect(await state(ws1, failing.sourceId)).toMatchObject({ resolve_state: "pending" });

    // database failure on the second fact: the first is rolled back too
    const ws2 = await kit.newWorkspace();
    const marker = `FAILME-${randomUUID()}`;
    const fn = `fail_fact_${randomUUID().replace(/-/g, "")}`;
    await kit.pool().query(
      `create function ${fn}() returns trigger language plpgsql as $$ begin if new.object = '${marker}' then raise exception 'boom'; end if; return new; end $$`,
    );
    await kit.pool().query(`create trigger ${fn} before insert on facts for each row execute function ${fn}()`);
    try {
      const dbFail = await seed(ws2, { snippet: "private-mail-text Lead and Buyer" });
      const two = makeAi(() =>
        JSON.stringify({
          facts: [
            { predicate: "stage", object: "Lead", quote: "Lead", confidence: 0.9 },
            { predicate: "role", object: marker, quote: "Buyer", confidence: 0.9 },
          ],
        }),
      );
      await expect(resolveReleasedItem(kit.pool(), { workspaceId: ws2, itemId: dbFail.id }, { ai: two.ai })).rejects.toSatisfy(
        (e: unknown) => e instanceof ExtractionUnavailableError && !e.message.includes("private-mail-text"),
      );
      await run(ws2, two.ai, dbFail);
      expect(await written(ws2)).toEqual({ f: 0, e: 0 });
      expect(await state(ws2, dbFail.sourceId)).toMatchObject({ resolve_state: "pending" });
    } finally {
      await kit.pool().query(`drop trigger if exists ${fn} on facts`);
      await kit.pool().query(`drop function if exists ${fn}()`);
    }

    // closed budget
    const ws3 = await kit.newWorkspace();
    const closed = await seed(ws3, { snippet });
    const shut = makeAi(() => out("job title", "Buyer", "the Buyer"), { open: false });
    const lines: string[] = [];
    await run(ws3, shut.ai, closed, lines);
    expect(shut.calls.requests).toHaveLength(0);
    expect(await written(ws3)).toEqual({ f: 0, e: 0 });
    const skipped = lines.filter((l) => l.includes("extract skipped"));
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toContain("cap_reached");
    expect(skipped[0]).not.toContain("private-mail-text");
    expect(await state(ws3, closed.sourceId)).toMatchObject({ resolve_state: "resolved" });
  });

  it("MEM-19 another workspace's item is not found and the egress row has no content", async () => {
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const subject = "Subject-unique-text";
    const snippet = "Snippet-unique-text I am the Buyer";
    const item = await seed(a, { subject, snippet });
    const bContact = String((await kit.pool().query("insert into contacts (workspace_id, first_name) values ($1, 'Bea') returning id", [b])).rows[0].id);
    const { ai, calls } = makeAi(() => out("job title", "Buyer", "the Buyer"), { egress: true });
    const snapshot = async () => ({
      b: [await kit.count("contacts", b), await kit.count("facts", b), await kit.count("field_values", b), await kit.count("proposals", b)],
      a: [await kit.count("contacts", a), await kit.count("facts", a)],
    });
    const before = await snapshot();

    await expect(resolveReleasedItem(kit.pool(), { workspaceId: b, itemId: item.id }, { ai })).rejects.toBeInstanceOf(ItemNotFoundError);

    expect(calls.requests).toHaveLength(0);
    expect(await snapshot()).toEqual(before);
    expect(await rows("select id from contacts where workspace_id = $1", [b])).toEqual([{ id: bContact }]);

    await resolveReleasedItem(kit.pool(), { workspaceId: a, itemId: item.id }, { ai });
    expect(await kit.count("facts", a)).toBe(1);
    expect(await kit.count("facts", b)).toBe(0);

    const egress = await rows("select * from ai_egress_log where workspace_id = $1 and task = 'memory.extract'", [a]);
    expect(egress).toHaveLength(1);
    expect(egress[0]).toMatchObject({ task: "memory.extract", provider: "fake" });
    expect(egress[0]?.data_classes).toEqual(expect.arrayContaining(["mail_metadata", "mail_body"]));
    expect(String(egress[0]?.purpose).trim().length).toBeGreaterThan(0);
    const dump = JSON.stringify(egress[0]);
    expect(dump).not.toContain("Subject-unique-text");
    expect(dump).not.toContain("Snippet-unique-text");
    expect(await rows("select id from ai_egress_log where workspace_id = $1", [b])).toHaveLength(0);
  });
});
