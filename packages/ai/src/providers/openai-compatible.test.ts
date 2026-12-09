import { describe, expect, it } from "vitest";
import { ProviderError } from "./anthropic.ts";
import { createOllamaProvider, createOpenAiCompatibleProvider } from "./openai-compatible.ts";
import { fixture, req, stubFetch } from "./test-support.ts";

const models = { small: "m-small", mid: "m-mid", large: "m-large" };

async function codeOf(p: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ProviderError) return { code: e.code, message: e.message };
    throw e;
  }
  throw new Error("expected a ProviderError");
}

describe("AIR-20 chat completions contract", () => {
  it("AIR-20 request and response are mapped", async () => {
    const { fn, seen } = stubFetch(fixture("openai-success"));
    const p = createOpenAiCompatibleProvider({
      baseUrl: "https://api.example-llm.com/v1", apiKey: "k1", models, fetch: fn,
    });
    const out = await p.complete(req({ tier: "mid", system: "S", user: "<data>x</data>" }));
    expect(seen).toHaveLength(1);
    const s = seen[0];
    if (!s) throw new Error("no request seen");
    expect(s.method).toBe("POST");
    expect(s.url).toBe("https://api.example-llm.com/v1/chat/completions");
    expect(s.headers["authorization"]).toBe("Bearer k1");
    expect(s.body["model"]).toBe("m-mid");
    expect(s.body["max_tokens"]).toBe(100);
    expect(s.body["messages"]).toEqual([
      { role: "system", content: "S" },
      { role: "user", content: "<data>x</data>" },
    ]);
    expect(out.text).toBe('{"ok":true}');
    expect(out.usage).toEqual({ inputTokens: 123, outputTokens: 45, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(out.costMicroUsd).toBeNull();
    expect([p.id, p.host, p.modelFor("large")]).toEqual(["openai-compatible", "api.example-llm.com", "m-large"]);
  });
});

describe("AIR-21 incomplete or failed completions", () => {
  it("AIR-21 length, content filter and 500 throw coded errors", async () => {
    const cases: [string, number, string][] = [
      ["openai-length", 200, "length"],
      ["openai-content-filter", 200, "content_filter"],
      ["openai-500", 500, "http_500"],
    ];
    for (const [name, status, code] of cases) {
      const { fn } = stubFetch(fixture(name), status);
      const p = createOpenAiCompatibleProvider({
        baseUrl: "https://api.example-llm.com/v1", apiKey: "k1", models, fetch: fn,
      });
      const err = await codeOf(p.complete(req({ tier: "mid", user: "<data>secret-prompt</data>" })));
      expect(err.code).toBe(code);
      expect(err.message).not.toContain("secret-prompt");
      expect(err.message).not.toContain("k1");
      expect(err.message).not.toContain("echoing");
    }
  });
});

describe("AIR-22 Ollama preset", () => {
  it("AIR-22 Ollama sends no authorization header", async () => {
    const { fn, seen } = stubFetch(fixture("openai-success"));
    const p = createOllamaProvider({
      models: { ...models, small: "llama3.2" },
      fetch: fn,
      env: { AI_ALLOW_PRIVATE_ENDPOINTS: "true" },
    });
    await p.complete(req({ tier: "small" }));
    expect(seen).toHaveLength(1);
    const s = seen[0];
    if (!s) throw new Error("no request seen");
    expect(s.method).toBe("POST");
    expect(s.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(s.body["model"]).toBe("llama3.2");
    expect(s.headers).not.toHaveProperty("authorization");
    expect(p.id).toBe("ollama");
  });
});
