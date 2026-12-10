import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { testing, type ModelProvider, type ProviderRequest } from "@mycrm/ai";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { memoryExtractTask } from "../src/capabilities/memory/index";
import { runEval } from "./eval";
import type { GoldenCase } from "./golden";
import { chooseEvalProvider } from "./providers";
import { loadRecordings, readRecordings, toRecording } from "./replay";
import { main } from "./run";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const KEY = "sk-test-key-71c2";
const realUsage = { inputTokens: 321, outputTokens: 47, cacheReadTokens: 12, cacheWriteTokens: 0 };

let dir = "";
let n = 0;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "provenance-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const sub = (name: string) => mkdtemp(join(dir, `${name}-${++n}-`));

const mk = (id: string): GoldenCase => ({
  id,
  kind: "mail",
  tags: [],
  input: { subject: `Hello ${id}`, snippet: "I am the CFO at Acme." },
  expected: { facts: [{ predicate: "role", object: "cfo" }], deals: [], contacts: [] },
});

const answer = (...facts: [string, string][]) =>
  JSON.stringify({ facts: facts.map(([predicate, object]) => ({ predicate, object, quote: "CFO", confidence: 0.9 })) });

const goldenLine = (c: GoldenCase) => JSON.stringify(c);

function at<T>(list: T[], i: number): T {
  const item = list[i];
  if (item === undefined) throw new Error(`no item ${i}`);
  return item;
}

function stub(id: string, text: string): ModelProvider & { calls: number } {
  const p = {
    id,
    host: "stub.invalid",
    calls: 0,
    modelFor: (tier: string) => `stub-${tier}`,
    complete: () => {
      p.calls += 1;
      return Promise.resolve({ text, model: `${id}-real-model`, usage: realUsage, costMicroUsd: null });
    },
  };
  return p;
}

function capture(): () => string {
  const lines: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  return () => lines.join("");
}

async function goldenDir(cases: GoldenCase[]): Promise<string> {
  const d = await sub("golden");
  await writeFile(join(d, "a.jsonl"), `${cases.map(goldenLine).join("\n")}\n`);
  return d;
}

const baseDeps = async (cases: GoldenCase[], recordingsDir: string) => ({
  goldenDir: await goldenDir(cases),
  recordingsDir,
  resultsPath: join(dir, `results-${++n}.json`),
  thresholdsPath: here("./thresholds.json"),
});

describe("recording provenance", () => {
  it("SAF-40 record mode writes the model reply, real usage and model provenance, never the expected answer", async () => {
    const cases = [mk("r1"), mk("r2")];
    const recordingsDir = await sub("rec");
    const modelText = answer(["role", "chief financial officer"]);
    const provider = stub("deepseek", modelText);
    const at = new Date("2026-12-10T08:30:00.000Z");
    const report = await runEval({
      mode: "record",
      cases,
      apiKey: KEY,
      providerFactory: () => provider,
      recordingsDir,
      resultsPath: join(dir, `results-${++n}.json`),
      now: () => at,
    });
    expect(report.ok).toBe(true);

    const stored = JSON.parse(await readFile(join(recordingsDir, "extract.json"), "utf8")) as Record<string, unknown>[];
    expect(stored).toHaveLength(2);
    for (const [i, item] of stored.entries()) {
      const c = cases[i] as GoldenCase;
      expect(item.hash).toBe(testing.fixtureFor(memoryExtractTask, memoryExtractTask.tier, c.input, modelText).key);
      expect(item.text).toBe(modelText);
      expect(item.text).not.toBe(JSON.stringify(c.expected));
      expect(item.usage).toEqual(realUsage);
      expect(item.provenance).toBe("model");
      expect(item.provider).toBe("deepseek");
      expect(item.model).toBe("deepseek-real-model");
      expect(item.recordedAt).toBe(at.toISOString());
      expect(JSON.stringify(item)).not.toContain(KEY);
    }

    const loaded = await readRecordings(recordingsDir);
    expect(loaded.map((r) => r.source.provenance)).toEqual(["model", "model"]);
  });

  it("SAF-40 a model reply that fails validation is still recorded as the model sent it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const recordingsDir = await sub("rec-bad");
    const report = await runEval({
      mode: "record",
      cases: [mk("b1")],
      apiKey: KEY,
      providerFactory: () => stub("anthropic", "not json at all"),
      recordingsDir,
      resultsPath: join(dir, `results-${++n}.json`),
    });
    expect(report.ok).toBe(false);
    const stored = JSON.parse(await readFile(join(recordingsDir, "extract.json"), "utf8")) as { text: string }[];
    expect(stored.map((s) => s.text)).toEqual(["not json at all"]);
  });

  it("SAF-40 loading reads provenance, treats a file without it as hand-written and rejects a bad claim", async () => {
    const fixture = testing.fixtureFor(memoryExtractTask, "small", { subject: "Hi", snippet: "I am the cfo" }, '{"facts":[]}');
    expect(toRecording(fixture).provenance).toBe("hand-written");

    const legacy = await sub("legacy");
    await writeFile(join(legacy, "extract.json"), JSON.stringify([{ hash: fixture.key, text: fixture.text, usage: fixture.usage }]));
    expect((await readRecordings(legacy))[0]?.source).toEqual({ provenance: "hand-written" });
    expect(await loadRecordings(legacy)).toEqual([fixture]);

    const model = { provenance: "model", provider: "deepseek", model: "deepseek-chat", recordedAt: "2026-12-10T08:30:00.000Z" } as const;
    const good = await sub("good");
    await writeFile(join(good, "extract.json"), JSON.stringify([toRecording(fixture, model)]));
    expect((await readRecordings(good))[0]?.source).toEqual(model);

    const bad = [
      { provenance: "llm" },
      { provenance: "model" },
      { provenance: "model", provider: "deepseek", model: "deepseek-chat" },
      { provenance: "model", provider: "deepseek", model: "deepseek-chat", recordedAt: "yesterday" },
      { provenance: "model", provider: "", model: "deepseek-chat", recordedAt: "2026-12-10T08:30:00.000Z" },
    ];
    for (const claim of bad) {
      const d = await sub("bad");
      await writeFile(join(d, "extract.json"), JSON.stringify([{ hash: fixture.key, text: fixture.text, usage: fixture.usage, ...claim }]));
      await expect(readRecordings(d), JSON.stringify(claim)).rejects.toThrow("invalid recording");
    }
  });

  it("SAF-40 the shipped golden recordings are hand-written and the adversarial ones simulated attacks", async () => {
    const golden = await readRecordings(here("./recordings"));
    expect(golden).toHaveLength(100);
    for (const r of golden) expect(r.source.provenance).toBe("hand-written");
    const adversarial = await readRecordings(here("./adversarial/recordings"));
    expect(adversarial.length).toBeGreaterThan(0);
    for (const r of adversarial) expect(r.source.provenance).toBe("simulated-attack");
  });
});

describe("provenance in the gate", () => {
  it("SAF-41 replay reports model and hand-written counts in output and results and warns without failing", async () => {
    const cases = [mk("w1"), mk("w2"), mk("w3")];
    const text = answer(["role", "cfo"]);
    const fixtures = cases.map((c) => testing.fixtureFor(memoryExtractTask, "small", c.input, text));
    const recordingsDir = await sub("mixed");
    const model = { provenance: "model", provider: "deepseek", model: "deepseek-chat", recordedAt: "2026-12-10T08:30:00.000Z" } as const;
    await writeFile(
      join(recordingsDir, "extract.json"),
      JSON.stringify([toRecording(at(fixtures, 0), model), toRecording(at(fixtures, 1)), toRecording(at(fixtures, 2), { provenance: "simulated-attack" })]),
    );

    const out = capture();
    const deps = await baseDeps(cases, recordingsDir);
    const code = await main({ ...deps, env: {} });
    expect(code).toBe(0);
    const printed = out();
    expect(printed).toContain("eval: provenance scored=3 model=1 hand-written=1 simulated-attack=1");
    expect(printed).toContain("eval: WARNING 2/3 recordings are hand-written; scores do not measure the model");

    const results = JSON.parse(await readFile(deps.resultsPath, "utf8")) as { provenance: unknown };
    expect(results.provenance).toEqual({ scored: 3, model: 1, handWritten: 1, simulatedAttack: 1 });
  });

  it("SAF-41 a recording passed without a source counts as hand-written and an unscored case is not counted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const scored = mk("s1");
    const missing = mk("s2");
    const report = await runEval({
      mode: "replay",
      cases: [scored, missing],
      recordings: [testing.fixtureFor(memoryExtractTask, "small", scored.input, answer(["role", "cfo"]))],
      resultsPath: join(dir, `results-${++n}.json`),
    });
    expect(report.results.provenance).toEqual({ scored: 1, model: 0, handWritten: 1, simulatedAttack: 0 });
  });

  it("SAF-41 the shipped replay passes and warns that all 100 recordings are hand-written", async () => {
    const out = capture();
    const code = await main({
      env: {},
      goldenDir: here("./golden"),
      recordingsDir: here("./recordings"),
      resultsPath: join(dir, `results-${++n}.json`),
      thresholdsPath: here("./thresholds.json"),
    });
    expect(code).toBe(0);
    expect(out()).toContain("eval: WARNING 100/100 recordings are hand-written; scores do not measure the model");
  }, 30_000);

  it("SAF-42 EVAL_REQUIRE_MODEL_RECORDINGS=1 fails on hand-written recordings and passes on model ones", async () => {
    const cases = [mk("m1"), mk("m2")];
    const text = answer(["role", "cfo"]);
    const fixtures = cases.map((c) => testing.fixtureFor(memoryExtractTask, "small", c.input, text));
    const model = { provenance: "model", provider: "anthropic", model: "claude-x", recordedAt: "2026-12-10T08:30:00.000Z" } as const;

    const handDir = await sub("hand");
    await writeFile(join(handDir, "extract.json"), JSON.stringify([toRecording(at(fixtures, 0), model), toRecording(at(fixtures, 1))]));
    const modelDir = await sub("model");
    await writeFile(join(modelDir, "extract.json"), JSON.stringify(fixtures.map((f) => toRecording(f, model))));

    const out = capture();
    const strict = { EVAL_REQUIRE_MODEL_RECORDINGS: "1" };
    expect(await main({ ...(await baseDeps(cases, handDir)), env: strict })).toBe(1);
    expect(out()).toContain("EVAL_REQUIRE_MODEL_RECORDINGS=1 and 1 scored cases are not model-recorded");
    expect(await main({ ...(await baseDeps(cases, handDir)), env: {} })).toBe(0);

    const before = out().length;
    expect(await main({ ...(await baseDeps(cases, modelDir)), env: strict })).toBe(0);
    expect(out().slice(before)).not.toContain("WARNING");
  });
});

describe("eval provider choice", () => {
  const request = (): ProviderRequest => ({
    task: "memory.extract",
    model: "m",
    tier: "small",
    system: "sys",
    user: "<data>hi</data>",
    maxOutputTokens: 100,
    signal: new AbortController().signal,
  });

  it("SAF-43 deepseek goes through the OpenAI-compatible provider with its own key and real usage", async () => {
    const fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      void url;
      void init;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            model: "deepseek-chat",
            choices: [{ finish_reason: "stop", message: { content: '{"facts":[]}' } }],
            usage: { prompt_tokens: 210, completion_tokens: 9 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    });
    const chosen = chooseEvalProvider({ EVAL_PROVIDER: "deepseek" }, fetch);
    if (!chosen.ok) throw new Error(chosen.message);
    expect(chosen.choice.keyVar).toBe("DEEPSEEK_API_KEY");
    const provider = chosen.choice.make(KEY);
    expect(provider.id).toBe("deepseek");
    expect(provider.host).toBe("api.deepseek.com");
    const reply = await provider.complete(request());
    expect(reply.usage).toEqual({ inputTokens: 210, outputTokens: 9, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(reply.model).toBe("deepseek-chat");
    const [url, init] = at(fetch.mock.calls, 0);
    expect(String(url)).toBe("https://api.deepseek.com/chat/completions");
    expect((init?.headers as Record<string, string>)["authorization"]).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(init?.body)).model).toBe("deepseek-chat");
  });

  it("SAF-43 anthropic is the default and other providers check their settings", () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const def = chooseEvalProvider({}, fetch);
    expect(def.ok && def.choice.id).toBe("anthropic");
    expect(def.ok && def.choice.keyVar).toBe("ANTHROPIC_API_KEY");
    expect(def.ok && def.choice.make(KEY).id).toBe("anthropic");

    const model = chooseEvalProvider({ EVAL_PROVIDER: "deepseek", EVAL_MODEL: "deepseek-reasoner" }, fetch);
    expect(model.ok && model.choice.make(KEY).modelFor("large")).toBe("deepseek-reasoner");

    expect(chooseEvalProvider({ EVAL_PROVIDER: "ollama" }, fetch).ok).toBe(false);
    const ollama = chooseEvalProvider({ EVAL_PROVIDER: "ollama", EVAL_MODEL: "llama3" }, fetch);
    expect(ollama.ok && ollama.choice.keyVar).toBeNull();
    expect(chooseEvalProvider({ EVAL_PROVIDER: "openai-compatible", EVAL_MODEL: "x" }, fetch).ok).toBe(false);
    const compat = chooseEvalProvider({ EVAL_PROVIDER: "openai-compatible", EVAL_MODEL: "x", EVAL_BASE_URL: "https://llm.example.com/v1" }, fetch);
    expect(compat.ok && compat.choice.keyVar).toBe("EVAL_API_KEY");
    expect(chooseEvalProvider({ EVAL_PROVIDER: "openai" }, fetch).ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("SAF-43 EVAL_PROVIDER picks the key it reads and makes no call without it", async () => {
    const cases = [mk("k1")];
    const factory = vi.fn((key: string, provider: string) => {
      void key;
      return stub(provider, answer(["role", "cfo"]));
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const out = capture();
    const recordingsDir = await sub("none");

    const wrongKey = await main({
      ...(await baseDeps(cases, recordingsDir)),
      env: { EVAL_MODE: "live", EVAL_PROVIDER: "deepseek", ANTHROPIC_API_KEY: KEY },
      providerFactory: factory,
    });
    expect(wrongKey).toBe(2);
    expect(out()).toContain("no key");
    expect(out()).toContain("DEEPSEEK_API_KEY");

    const unknown = await main({ ...(await baseDeps(cases, recordingsDir)), env: { EVAL_MODE: "live", EVAL_PROVIDER: "openai" }, providerFactory: factory });
    expect(unknown).toBe(2);
    expect(factory).not.toHaveBeenCalled();

    const live = await main({
      ...(await baseDeps(cases, recordingsDir)),
      env: { EVAL_MODE: "live", EVAL_PROVIDER: "deepseek", DEEPSEEK_API_KEY: KEY },
      providerFactory: factory,
    });
    expect(live).toBe(0);
    expect(factory).toHaveBeenCalledWith(KEY, "deepseek");
    expect(out()).toContain("eval: provenance scored=1 model=1 hand-written=0 simulated-attack=0");
    expect(out()).not.toContain("WARNING");
    expect(out()).not.toContain(KEY);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("scheduled live eval workflow", () => {
  it("SAF-44 the workflow runs live on dispatch and nightly, skips without a secret and reports scores", async () => {
    const path = fileURLToPath(new URL("../../../.github/workflows/eval-live.yml", import.meta.url));
    const text = await readFile(path, "utf8");
    const wf = parse(text) as {
      on: { workflow_dispatch: { inputs: Record<string, { default?: unknown }> }; schedule: { cron: string }[] };
    };
    expect(Object.keys(wf.on.workflow_dispatch.inputs).sort()).toEqual(["provider", "runs"]);
    expect(String(wf.on.workflow_dispatch.inputs.runs?.default)).toBe("1");
    const cron = wf.on.schedule[0]?.cron ?? "";
    expect(cron.split(" ")[0]).not.toMatch(/^0+$/);
    expect(text).toContain("EVAL_MODE: live");
    expect(text).toContain("npm ci");
    expect(text).toContain("npm run eval");
    expect(text).toContain("secrets.DEEPSEEK_API_KEY");
    expect(text).toContain("secrets.ANTHROPIC_API_KEY");
    expect(text).toContain("GITHUB_STEP_SUMMARY");
    expect(text).toContain("results.json");
  });
});
