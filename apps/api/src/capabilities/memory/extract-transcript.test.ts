import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { ExtractionUnavailableError, extractTranscriptFacts } from "./index";
import { enabled, makeAi, makeProvider } from "./extract-kit.test";
import { reply, tfact, useTranscriptDb } from "./transcript-kit.test";

/** A pool whose second evidence insert fails, so a write dies midway. */
function failingWrites(pool: pg.Pool, secret: string): pg.Pool {
  let inserts = 0;
  return new Proxy(pool, {
    get(target, prop) {
      if (prop !== "connect") {
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      }
      return async () => {
        const client = await target.connect();
        const original = client.query.bind(client) as (...a: unknown[]) => unknown;
        (client as { query: unknown }).query = (...args: unknown[]) => {
          const first = args[0];
          const text = typeof first === "string" ? first : ((first as { text?: string } | undefined)?.text ?? "");
          inserts += text.includes("insert into field_values") ? 1 : 0;
          if (text.includes("insert into field_values") && inserts === 2) {
            return Promise.reject(Object.assign(new Error(`write failed ${secret}`), { code: "XX000" }));
          }
          return original(...args);
        };
        return client;
      };
    },
  });
}

describe.skipIf(!enabled)("memory transcript extraction (database)", () => {
  const kit = useTranscriptDb();
  const run = (ai: ReturnType<typeof makeAi>, ws: string, transcriptId: string, userId: string, pool: pg.Pool = kit.pool(), report?: (l: string) => void) =>
    extractTranscriptFacts(pool, ai, { workspaceId: ws, transcriptId, userId }, report ? { report } : {});

  it("MTG-39 a quote from another segment or an unknown index is dropped", async () => {
    const ws = await kit.newWorkspace();
    const member = await kit.member(ws);
    const { id, contacts } = await kit.setup(ws, { names: ["Ann", "Bob"] });
    const provider = makeProvider(() =>
      reply(
        tfact(0, "budget", "40k", 3, "budget is 40k"), // kept
        tfact(0, "role", "Operations Manager", 1, "budget is 40k"), // the quote is only in segment 3
        tfact(0, "seats", "two", 999, "two seats"), // no segment 999
        tfact(5, "seats", "two", 2, "two seats"), // no contact 5
        tfact(0, "title", "Manager", 1, "Operations Manager", 0.1), // below the confidence threshold
        tfact(1, "role", "Operations Manager", 1, "OPERATIONS MANAGER"), // case-insensitive, kept as the segment writes it
        tfact(1, "role", "Owner", 1, "joined Acme"), // repeated predicate for contact 1: the first wins
        tfact(1, "budget", "40k", 3, "budget is 40k"), // same predicate, other contact: kept
      ),
    );

    const result = await run(makeAi(provider), ws, id, member.user);

    expect(result).toEqual({ status: "done", proposalId: null, written: 3 });
    expect((await kit.activeFacts(ws, contacts[0] ?? "")).map((f) => [f.predicate, f.object])).toEqual([["budget", "40k"]]);
    expect((await kit.activeFacts(ws, contacts[1] ?? "")).map((f) => [f.predicate, f.object])).toEqual([
      ["budget", "40k"],
      ["role", "Operations Manager"],
    ]);
    const quote = await kit.rows("select quote from field_values where workspace_id = $1 and record_id = $2 and field = 'fact:role'", [ws, contacts[1]]);
    expect(quote).toEqual([{ quote: "Operations Manager" }]);

    // nothing kept: done, no proposal, and the model is asked once
    const other = await kit.setup(ws);
    const none = makeProvider(() => reply(tfact(0, "x", "y", 999, "q"), tfact(0, "z", "y", 1, "not in the segment")));
    expect(await run(makeAi(none), ws, other.id, member.user)).toEqual({ status: "done", proposalId: null, written: 0 });
    expect(none.requests).toHaveLength(1);
    expect(await kit.count("proposals", ws)).toBe(0);
    expect(await kit.count("field_values", ws, `record_id = '${other.contacts[0] ?? ""}'`)).toBe(0);
  });

  it("MTG-66 each failure writes nothing and logs no text", async () => {
    const secret = "Zelda";
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const lines: string[] = [];
    const two = (): string => reply(tfact(0, "budget", "40k", 3, "budget is 40k"), tfact(0, "role", "Operations Manager", 1, "Operations Manager"));
    const prepare = async () => {
      const ws = await kit.newWorkspace();
      const member = await kit.member(ws);
      const made = await kit.setup(ws, { names: [secret] });
      return { ws, member, id: made.id };
    };
    const nothing = async (ws: string) => {
      for (const table of ["facts", "field_values", "proposals"]) expect(await kit.count(table, ws)).toBe(0);
    };
    const clean = (text: string) => {
      for (const word of [secret, "budget is 40k", "Operations Manager", "Thanks everyone"]) expect(text).not.toContain(word);
    };

    try {
      const refused = await prepare();
      await kit.autonomy(refused.ws, "off");
      const p1 = makeProvider(two);
      expect(await run(makeAi(p1), refused.ws, refused.id, refused.member.user, kit.pool(), (l) => lines.push(l))).toEqual({ status: "skipped", code: "not_admitted" });
      expect(p1.requests).toHaveLength(0);
      await nothing(refused.ws);

      const down = await prepare();
      const p2 = makeProvider(() => {
        throw new Error(`provider down ${secret} budget is 40k`);
      });
      const err = await run(makeAi(p2), down.ws, down.id, down.member.user, kit.pool(), (l) => lines.push(l)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ExtractionUnavailableError);
      clean((err as Error).message);
      await nothing(down.ws);

      const closed = await prepare();
      const p3 = makeProvider(two);
      expect(await run(makeAi(p3, { open: false }), closed.ws, closed.id, closed.member.user, kit.pool(), (l) => lines.push(l))).toEqual({ status: "skipped", code: "budget_unavailable" });
      expect(p3.requests).toHaveLength(0);
      await nothing(closed.ws);

      const invalid = await prepare();
      const p4 = makeProvider(() => "not json {");
      expect(await run(makeAi(p4), invalid.ws, invalid.id, invalid.member.user, kit.pool(), (l) => lines.push(l))).toEqual({ status: "skipped", code: "invalid_output" });
      await nothing(invalid.ws);

      const broken = await prepare();
      const p5 = makeProvider(two);
      const failure = await run(makeAi(p5), broken.ws, broken.id, broken.member.user, failingWrites(kit.pool(), secret), (l) => lines.push(l)).catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(ExtractionUnavailableError);
      clean((failure as Error).message);
      await nothing(broken.ws);

      clean(lines.join("\n"));
      clean(spies.flatMap((s) => s.mock.calls.map((call) => call.map(String).join(" "))).join("\n"));
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});
