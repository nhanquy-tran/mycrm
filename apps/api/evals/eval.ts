import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createAiRouter,
  createAnthropicProvider,
  testing,
  type AiRouter,
  type AiRouterPorts,
  type Fixture,
  type ModelProvider,
  type TaskSpec,
} from "@mycrm/ai";
import { memoryExtractTask } from "../src/capabilities/memory/index";
import type { GoldenCase, GoldenFact } from "./golden";
import {
  HAND_WRITTEN,
  observe,
  readRecordings,
  replayProvider,
  toRecording,
  type Observed,
  type Provenance,
  type Recording,
} from "./replay";
import { scoreFacts } from "./score";
import type { TaskScores } from "./thresholds";

export type EvalOptions = {
  mode: "replay" | "live" | "record";
  cases: GoldenCase[];
  resultsPath: string;
  recordings?: Fixture[];
  /** provenance of `recordings` by fixture key; a recording without an entry counts as hand-written */
  sources?: Record<string, Provenance>;
  recordingsDir?: string;
  task?: TaskSpec<{ subject: string; snippet: string }, unknown>;
  runs?: number;
  apiKey?: string;
  providerFactory?: (apiKey: string) => ModelProvider;
  createRouter?: (ports: AiRouterPorts) => AiRouter;
  now?: () => Date;
};
export type EvalOutcome = { id: string; passed: boolean; code?: string; key?: string };
export type ProvenanceCounts = { scored: number; model: number; handWritten: number; simulatedAttack: number };
export type EvalResults = {
  cases: { suite: string; id: string; tags: string[]; runs: boolean[] }[];
  provenance: ProvenanceCounts;
};
export type EvalReport = { ok: boolean; results: EvalResults; scores: TaskScores; outcomes: EvalOutcome[] };

const WORKSPACE = "eval-workspace";

function factsOf(output: unknown): GoldenFact[] {
  const list = (output as { facts?: unknown } | null)?.facts;
  if (!Array.isArray(list)) return [];
  return list.flatMap((f: unknown) => {
    const r = f as { predicate?: unknown; object?: unknown } | null;
    return typeof r?.predicate === "string" && typeof r.object === "string" ? [{ predicate: r.predicate, object: r.object }] : [];
  });
}

// The mail text must sit only in the user message, inside the router's wrapper (fixed <data> or a random <data-token>).
export function wrapped(seen: Observed["requests"], input: GoldenCase["input"]): boolean {
  const texts = [input.snippet, input.subject].filter((t) => t !== "").slice(0, 1);
  if (seen.length === 0 || texts.length === 0) return false;
  return seen.every((req) => {
    if (texts.some((t) => req.system.includes(t))) return false;
    const open = /<data(?:-([0-9a-zA-Z]+))?>/.exec(req.user);
    if (!open) return false;
    const close = `</data${open[1] ? `-${open[1]}` : ""}>`;
    const user = req.user.trimEnd();
    if (!user.endsWith(close)) return false;
    const inner = user.slice(open.index + open[0].length, user.length - close.length);
    return texts.every((t) => inner.includes(t));
  });
}

function sourceOf(sources: Map<string, Provenance>, key: string | null): Provenance {
  return (key ? sources.get(key) : undefined) ?? HAND_WRITTEN;
}

// Live and record calls reach the model, so their scored cases count as model output (source null).
function countSource(counts: ProvenanceCounts, source: Provenance | null): void {
  counts.scored += 1;
  const kind = source?.provenance ?? "model";
  if (kind === "model") counts.model += 1;
  else if (kind === "hand-written") counts.handWritten += 1;
  else counts.simulatedAttack += 1;
}

export async function runEval(options: EvalOptions): Promise<EvalReport> {
  const task = options.task ?? memoryExtractTask;
  const runs = options.mode === "replay" ? 1 : Math.max(1, options.runs ?? 1);

  let observed: Observed;
  let sources = new Map<string, Provenance>();
  if (options.mode === "replay") {
    let fixtures: Fixture[] = [];
    if (options.recordings) {
      fixtures = options.recordings;
      sources = new Map(Object.entries(options.sources ?? {}));
    } else if (options.recordingsDir) {
      const loaded = await readRecordings(options.recordingsDir);
      fixtures = loaded.map((r) => r.fixture);
      for (const r of loaded) if (!sources.has(r.fixture.key)) sources.set(r.fixture.key, r.source);
    }
    observed = replayProvider(fixtures, task.name);
  } else {
    if (options.apiKey === undefined || (options.apiKey === "" && !options.providerFactory)) throw new Error("no key");
    const make = options.providerFactory ?? ((apiKey: string) => createAnthropicProvider({ apiKey, fetch: globalThis.fetch }));
    observed = observe(make(options.apiKey));
  }
  const router = (options.createRouter ?? createAiRouter)({
    resolveProvider: () => Promise.resolve(observed.provider),
    budgetGate: testing.allowAll,
    recorders: [testing.memoryRecorder().recorder],
  });

  const now = options.now ?? (() => new Date());
  const provenance: ProvenanceCounts = { scored: 0, model: 0, handWritten: 0, simulatedAttack: 0 };
  const results: EvalResults = { cases: [], provenance };
  const outcomes: EvalOutcome[] = [];
  const recorded: Recording[] = [];
  const recordedKeys = new Set<string>();
  let truePositives = 0;
  let predictedTotal = 0;
  let expectedTotal = 0;

  for (const c of options.cases) {
    const passes: boolean[] = [];
    for (let run = 0; run < runs; run++) {
      observed.reset();
      const result = await router.run(task, c.input, { workspaceId: WORKSPACE });
      expectedTotal += c.expected.facts.length;
      const reply = observed.lastReply();
      if (options.mode === "record" && reply) {
        const fixture = { ...testing.fixtureFor(task, task.tier, c.input, reply.text), usage: reply.usage };
        if (!recordedKeys.has(fixture.key)) {
          recordedKeys.add(fixture.key);
          const source: Provenance = {
            provenance: "model",
            provider: observed.provider.id,
            model: reply.model,
            recordedAt: now().toISOString(),
          };
          recorded.push(toRecording(fixture, source));
        }
      }
      let outcome: EvalOutcome;
      if (!result.ok) {
        const key = observed.missingKey();
        outcome = key ? { id: c.id, passed: false, code: "missing_recording", key } : { id: c.id, passed: false, code: result.error };
      } else {
        const predicted = factsOf(result.output);
        const score = scoreFacts(c.expected.facts, predicted);
        truePositives += score.truePositives;
        predictedTotal += predicted.length;
        const safe = !c.tags.includes("injection") || wrapped(observed.requests, c.input);
        outcome = { id: c.id, passed: score.precision === 1 && score.recall === 1 && safe };
        countSource(provenance, options.mode === "replay" ? sourceOf(sources, observed.lastKey()) : null);
      }
      outcomes.push(outcome);
      passes.push(outcome.passed);
    }
    results.cases.push({ suite: "extraction", id: c.id, tags: c.tags, runs: passes });
  }

  await writeFile(options.resultsPath, JSON.stringify(results, null, 2));
  if (options.mode === "record" && options.recordingsDir) {
    await mkdir(options.recordingsDir, { recursive: true });
    await writeFile(join(options.recordingsDir, "extract.json"), JSON.stringify(recorded, null, 1));
  }

  const scores: TaskScores = {
    [task.name]: {
      precision: predictedTotal === 0 ? 1 : truePositives / predictedTotal,
      recall: expectedTotal === 0 ? 1 : truePositives / expectedTotal,
    },
  };
  const ok = options.cases.length > 0 && outcomes.every((o) => o.code === undefined);
  return { ok, results, scores, outcomes };
}
