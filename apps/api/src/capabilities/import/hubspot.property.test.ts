import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fetchHubspotPage, type HubspotCursor, type HubspotType } from "./hubspot-fetch";
import { after } from "./hubspot-sync";

// Fixed seed so CI is deterministic; fast-check prints the seed and path of any counterexample.
const runs = (numRuns: number) => ({ seed: 20261210, numRuns });

const numericId = fc.bigInt({ min: 1n, max: 10n ** 20n }).map(String);
const cursor: fc.Arbitrary<HubspotCursor> = fc.record({ ms: fc.integer({ min: 0, max: 50 }), id: numericId });
const key = (c: HubspotCursor) => `${c.ms}:${c.id}`;
const byOrder = (a: HubspotCursor, b: HubspotCursor) => a.ms - b.ms || (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0);

type Filter = { propertyName: string; operator: string; value: string };
type SearchBody = { filterGroups: { filters: Filter[] }[]; limit: number };

/** A stub HubSpot search that applies the request's filter groups the way HubSpot does: OR of ANDs, ids compared as numbers. */
function stubHubspot(type: HubspotType, records: HubspotCursor[], seen: SearchBody[]): typeof fetch {
  const modified = type === "contacts" ? "lastmodifieddate" : "hs_lastmodifieddate";
  const sorted = [...records].sort(byOrder);
  const holds = (r: HubspotCursor, f: Filter): boolean => {
    const left = f.propertyName === "hs_object_id" ? BigInt(r.id) : BigInt(r.ms);
    const right = BigInt(f.value);
    if (f.operator === "GT") return left > right;
    if (f.operator === "GTE") return left >= right;
    if (f.operator === "EQ") return left === right;
    throw new Error(`unexpected operator ${f.operator}`);
  };
  return async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as SearchBody;
    seen.push(body);
    const match = sorted.filter((r) => body.filterGroups.length === 0 || body.filterGroups.some((g) => g.filters.every((f) => holds(r, f))));
    const page = match.slice(0, body.limit);
    const results = page.map((r) => ({ id: r.id, properties: { [modified]: String(r.ms) } }));
    return new Response(JSON.stringify({ results, ...(match.length > body.limit ? { paging: { next: { after: String(body.limit) } } } : {}) }), { status: 200 });
  };
}

describe("hubspot cursor properties", () => {
  it("IMP-76 the cursor order is a strict total order on modified time, then numeric id", () => {
    fc.assert(
      fc.property(cursor, cursor, cursor, (a, b, c) => {
        expect(after(a, null)).toBe(true);
        expect(after(a, a)).toBe(false);
        const same = a.ms === b.ms && a.id === b.id;
        expect(Number(after(a, b)) + Number(after(b, a)) + Number(same)).toBe(1);
        expect(after(a, b)).toBe(byOrder(a, b) > 0);
        if (after(a, b) && after(b, c)) expect(after(a, c)).toBe(true);
      }),
      runs(1000),
    );
  });

  it("IMP-76 paging by cursor visits every record once in order over equal timestamps, and a replay is idempotent", async () => {
    const records = fc.uniqueArray(cursor, { selector: (c) => c.id, maxLength: 260, size: "max" });
    await fc.assert(
      fc.asyncProperty(records, fc.constantFrom<HubspotType>("contacts", "companies", "deals"), async (all, type) => {
        const seen: SearchBody[] = [];
        const deps = { fetch: stubHubspot(type, all, seen), sleep: async () => undefined };
        const visited: string[] = [];
        let current: HubspotCursor | null = null;
        for (let page = 0; page <= Math.ceil(all.length / 100); page++) {
          const result = await fetchHubspotPage(deps, "token", { kind: "search", type, cursor: current, lookback: false });
          if (!result.ok) throw new Error(result.reason);
          visited.push(...result.items.map((i) => key({ ms: i.modifiedMs, id: i.id })));
          const last = result.items[result.items.length - 1];
          const next: HubspotCursor | null = last && after({ ms: last.modifiedMs, id: last.id }, current) ? { ms: last.modifiedMs, id: last.id } : current;
          if (current && next) expect(after(next, current) || next === current).toBe(true);

          const replay = await fetchHubspotPage(deps, "token", { kind: "search", type, cursor: current, lookback: false });
          expect(replay).toEqual(result);
          current = next;
          if (!result.more) break;
        }
        expect(visited).toEqual([...all].sort(byOrder).map(key));
        for (const body of seen) expect(body.limit).toBe(100);
      }),
      // shrinking a 260-record history is slow; the seed and full counterexample are still printed
      { ...runs(60), endOnFailure: true },
    );
  });

  it("IMP-72 any HubSpot answer is a page or a failure reason and never throws", async () => {
    const answer = fc.record({
      status: fc.constantFrom(200, 200, 200, 400, 401, 403, 404, 429, 500, 503),
      body: fc.oneof(
        fc.json(),
        fc.string({ maxLength: 40 }),
        fc.record({
          results: fc.array(
            fc.oneof(
              fc.anything(),
              fc.record({ id: fc.oneof(numericId, fc.constant(""), fc.integer()), properties: fc.dictionary(fc.constantFrom("lastmodifieddate", "hs_lastmodifieddate", "email"), fc.oneof(fc.string(), fc.integer(), fc.constant(null))), updatedAt: fc.oneof(fc.string(), fc.integer()) }),
            ),
            { maxLength: 4 },
          ),
          paging: fc.anything(),
        }).map((o) => JSON.stringify(o)),
      ),
      retryAfter: fc.option(fc.oneof(fc.string({ maxLength: 4 }), fc.integer({ min: -5, max: 100 }).map(String)), { nil: null }),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(answer, { minLength: 3, maxLength: 3 }), fc.constantFrom<HubspotType>("contacts", "deals"), async (answers, type) => {
        let calls = 0;
        const waits: number[] = [];
        const deps = {
          fetch: (async () => {
            const a = answers[calls++] ?? answers[0];
            if (!a) throw new Error("no answer");
            return new Response(a.body, { status: a.status, headers: a.retryAfter === null ? {} : { "retry-after": a.retryAfter } });
          }) as typeof fetch,
          sleep: async (ms: number) => {
            waits.push(ms);
          },
        };
        const result = await fetchHubspotPage(deps, "token", { kind: "search", type, cursor: null, lookback: false });
        expect(calls).toBeLessThanOrEqual(3);
        for (const ms of waits) expect(ms >= 1000 && ms <= 10_000).toBe(true);
        if (result.ok) {
          for (const item of result.items) {
            expect(item.id).not.toBe("");
            expect(Number.isFinite(item.modifiedMs)).toBe(true);
          }
          expect(result.more).toBe(result.after !== null);
        } else {
          expect(["unauthorized", "rate_limited", "unavailable"]).toContain(result.reason);
        }
      }),
      runs(400),
    );
  });
});
