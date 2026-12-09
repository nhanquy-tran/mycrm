import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelProvider } from "@mycrm/ai";
import { runEval } from "./eval";
import { EvalInputError, loadGolden, type GoldenCase } from "./golden";
import { checkThresholds } from "./thresholds";

export type MainDeps = {
  env: Record<string, string | undefined>;
  goldenDir: string;
  recordingsDir: string;
  resultsPath: string;
  thresholdsPath: string;
  providerFactory?: (apiKey: string) => ModelProvider;
};

const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

export async function main(deps: MainDeps): Promise<number> {
  const mode = deps.env.EVAL_MODE ?? "replay";
  if (mode !== "replay" && mode !== "live" && mode !== "record") {
    out("eval: EVAL_MODE must be replay, live or record");
    return 2;
  }
  const apiKey = deps.env.ANTHROPIC_API_KEY;
  if (mode !== "replay" && !apiKey) {
    out("eval: no key");
    return 2;
  }

  try {
    const cases: GoldenCase[] = await loadGolden(deps.goldenDir);
    const repeats = Number.parseInt(deps.env.EVAL_RUNS ?? "1", 10);
    const report = await runEval({
      mode,
      cases,
      resultsPath: deps.resultsPath,
      recordingsDir: deps.recordingsDir,
      runs: Number.isFinite(repeats) ? Math.min(Math.max(repeats, 1), 20) : 1,
      ...(apiKey ? { apiKey } : {}),
      ...(deps.providerFactory ? { providerFactory: deps.providerFactory } : {}),
    });

    const passed = report.outcomes.filter((o) => o.passed).length;
    out(`eval: mode=${mode} cases=${cases.length} runs=${report.outcomes.length} passed=${passed}`);
    for (const o of report.outcomes.filter((x) => !x.passed)) {
      out(`fail ${o.id} ${o.code ?? "wrong_facts"}${o.key ? ` key=${o.key}` : ""}`);
    }
    for (const [task, s] of Object.entries(report.scores)) {
      out(`score ${task} precision=${s.precision.toFixed(3)} recall=${s.recall.toFixed(3)}`);
    }
    if (mode === "record") return report.ok ? 0 : 1;
    const checked = await checkThresholds(report.scores, deps.thresholdsPath);
    for (const failure of checked.failures) out(`threshold: ${failure}`);
    if (cases.length === 0) out("eval: no case was scored");
    return report.ok && checked.ok ? 0 : 1;
  } catch (err) {
    out(err instanceof EvalInputError ? `eval: ${err.message}` : "eval: unexpected error");
    return 1;
  }
}

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

if (process.argv[1] && resolve(process.argv[1]) === here("./run.ts")) {
  process.exitCode = await main({
    env: process.env,
    goldenDir: here("./golden"),
    recordingsDir: here("./recordings"),
    resultsPath: here("./results.json"),
    thresholdsPath: here("./thresholds.json"),
  });
}
