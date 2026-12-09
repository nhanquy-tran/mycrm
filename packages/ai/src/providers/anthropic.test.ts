import { describe, expect, it, vi } from "vitest";
import { createAnthropicProvider, ProviderError } from "./anthropic.ts";
import { fixture, req, stubFetch, testPrices } from "./test-support.ts";

async function codeOf(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ProviderError) return { code: e.code, message: e.message };
    throw e;
  }
  throw new Error("expected a ProviderError");
}

describe("AIR-10 tiers", () => {
  it("AIR-10 each tier sends its model and effort", async () => {
    const { fn, seen } = stubFetch(fixture("anthropic-success-cache"));
    const p = createAnthropicProvider({ apiKey: "k", fetch: fn, prices: testPrices });
    for (const tier of ["small", "mid", "large"] as const) await p.complete(req({ tier }));
    expect(seen.map((s) => [s.body["model"], s.body["output_config"]])).toEqual([
      ["claude-haiku-5-5", { effort: "low" }],
      ["claude-sonnet-5-5", { effort: "medium" }],
      ["claude-opus-5-5", { effort: "high" }],
    ]);
    expect([p.modelFor("small"), p.modelFor("mid"), p.modelFor("large")]).toEqual([
      "claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5",
    ]);
    expect([p.id, p.host]).toEqual(["anthropic", "api.anthropic.com"]);
  });
});

describe("AIR-11 request contract", () => {
  it("AIR-11 request headers and body match the contract", async () => {
    const { fn, seen } = stubFetch(fixture("anthropic-success-cache"));
    const p = createAnthropicProvider({ apiKey: "test-key", fetch: fn, prices: testPrices });
    await p.complete(req({ system: "S", user: "<data>x</data>" }));
    expect(seen).toHaveLength(1);
    const s = seen[0];
    if (!s) throw new Error("no request seen");
    expect(s.method).toBe("POST");
    expect(s.url).toBe("https://api.anthropic.com/v1/messages");
    expect(s.headers).toMatchObject({
      "x-api-key": "test-key", "anthropic-version": "2023-06-01", "content-type": "application/json",
    });
    expect(s.body["system"]).toEqual([{ type: "text", text: "S", cache_control: { type: "ephemeral" } }]);
    expect(s.body["messages"]).toEqual([{ role: "user", content: "<data>x</data>" }]);
    expect(s.body["max_tokens"]).toBe(100);
    for (const k of ["thinking", "temperature", "top_p", "top_k"]) expect(s.body).not.toHaveProperty(k);
  });

  it("AIR-11 a custom base url is used", async () => {
    const { fn, seen } = stubFetch(fixture("anthropic-success-cache"));
    const p = createAnthropicProvider({ apiKey: "k", fetch: fn, baseUrl: "http://localhost:9", prices: testPrices });
    await p.complete(req());
    expect(seen[0]?.url).toBe("http://localhost:9/v1/messages");
  });
});

describe("AIR-12 caching", () => {
  it("AIR-12 cache usage is reported", async () => {
    const { fn, seen } = stubFetch(fixture("anthropic-success-cache"));
    const p = createAnthropicProvider({ apiKey: "k", fetch: fn, prices: testPrices });
    const out = await p.complete(req());
    expect(JSON.stringify(seen[0]?.body["system"])).toContain('"cache_control":{"type":"ephemeral"}');
    expect(out.usage).toEqual({ inputTokens: 200, outputTokens: 40, cacheReadTokens: 1800, cacheWriteTokens: 0 });
  });
});

describe("AIR-14 errors", () => {
  it("AIR-14 refusal, max_tokens and 429 throw coded errors", async () => {
    const cases: [string, number, string][] = [
      ["anthropic-refusal", 200, "refusal"],
      ["anthropic-max-tokens", 200, "max_tokens"],
      ["anthropic-429", 429, "http_429"],
    ];
    for (const [name, status, code] of cases) {
      const { fn } = stubFetch(fixture(name), status);
      const p = createAnthropicProvider({ apiKey: "k", fetch: fn, prices: testPrices });
      const err = await codeOf(p.complete(req({ system: "SYSTEM-PROMPT-TEXT", user: "USER-TEXT-HERE" })));
      expect(err.code).toBe(code);
      expect(err.message).not.toContain("SYSTEM-PROMPT-TEXT");
      expect(err.message).not.toContain("USER-TEXT-HERE");
      expect(err.message).not.toContain("partial secret text");
    }
  });

  it("AIR-14 a body that is not the expected shape is bad_response", async () => {
    const { fn } = stubFetch({ unexpected: true });
    const p = createAnthropicProvider({ apiKey: "k", fetch: fn, prices: testPrices });
    expect((await codeOf(p.complete(req()))).code).toBe("bad_response");
  });

  it("AIR-14 a stalled request times out", async () => {
    const stalled: typeof globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    const p = createAnthropicProvider({ apiKey: "k", fetch: stalled, timeoutMs: 50, prices: testPrices });
    const started = Date.now();
    expect((await codeOf(p.complete(req()))).code).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("AIR-15 text blocks", () => {
  it("AIR-15 thinking blocks are skipped", async () => {
    const { fn } = stubFetch(fixture("anthropic-thinking"));
    const p = createAnthropicProvider({ apiKey: "k", fetch: fn, prices: testPrices });
    expect((await p.complete(req({ tier: "mid" }))).text).toBe('{"a":1}');
  });
});

describe("AIR-16 key", () => {
  it("AIR-16 missing key fails at startup and the key never leaks", async () => {
    const { fn } = stubFetch(fixture("anthropic-401"), 401);
    expect(() => createAnthropicProvider({ apiKey: "", fetch: fn })).toThrow();
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const p = createAnthropicProvider({ apiKey: "sk-test-123", fetch: fn, prices: testPrices });
    const err = await codeOf(p.complete(req()));
    expect(err.code).toBe("http_401");
    expect(err.message).not.toContain("sk-test-123");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("sk-test-123");
    spy.mockRestore();
  });
});
