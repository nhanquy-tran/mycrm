import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelProvider } from "@mycrm/ai";
import { runEval } from "./eval";
import { EvalInputError, loadGolden, type GoldenCase } from "./golden";
import { chooseEvalProvider, type EvalProviderId } from "./providers";
import { checkThresholds } from "./thresholds";

export type MainDeps = {
  env: Record<string, string | undefined>;
  goldenDir: string;
  recordingsDir: string;
  resultsPath: string;
  thresholdsPath: string;
  providerFactory?: (apiKey: string, provider: EvalProviderId) => ModelProvider;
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
  let apiKey: string | undefined;
  let make: ((apiKey: string) => ModelProvider) | undefined;
  if (mode !== "replay") {
    const chosen = chooseEvalProvider(deps.env);
    if (!chosen.ok) {
      out(`eval: ${chosen.message}`);
      return 2;
    }
    const { id, keyVar } = chosen.choice;
    apiKey = keyVar === null ? "" : deps.env[keyVar];
    if (apiKey === undefined || (keyVar !== null && apiKey.trim() === "")) {
      out(`eval: no key (EVAL_PROVIDER=${id} reads ${keyVar ?? "no key"})`);
      return 2;
    }
    const factory = deps.providerFactory;
    make = factory ? (key) => factory(key, id) : chosen.choice.make;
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
      ...(apiKey !== undefined ? { apiKey } : {}),
      ...(make ? { providerFactory: make } : {}),
    });

    const passed = report.outcomes.filter((o) => o.passed).length;
    out(`eval: mode=${mode} cases=${cases.length} runs=${report.outcomes.length} passed=${passed}`);
    for (const o of report.outcomes.filter((x) => !x.passed)) {
      out(`fail ${o.id} ${o.code ?? "wrong_facts"}${o.key ? ` key=${o.key}` : ""}`);
    }
    for (const [task, s] of Object.entries(report.scores)) {
      out(`score ${task} precision=${s.precision.toFixed(3)} recall=${s.recall.toFixed(3)}`);
    }
    const p = report.results.provenance;
    out(
      `eval: provenance scored=${p.scored} model=${p.model} hand-written=${p.handWritten} simulated-attack=${p.simulatedAttack}`,
    );
    const notModel = p.scored - p.model;
    let provenanceOk = true;
    if (mode === "replay" && notModel > 0) {
      out(`eval: WARNING ${notModel}/${p.scored} recordings are hand-written; scores do not measure the model`);
      if (deps.env.EVAL_REQUIRE_MODEL_RECORDINGS === "1") {
        out(`eval: EVAL_REQUIRE_MODEL_RECORDINGS=1 and ${notModel} scored cases are not model-recorded`);
        provenanceOk = false;
      }
    }
    if (mode === "record") return report.ok ? 0 : 1;
    const checked = await checkThresholds(report.scores, deps.thresholdsPath);
    for (const failure of checked.failures) out(`threshold: ${failure}`);
    if (cases.length === 0) out("eval: no case was scored");
    return report.ok && checked.ok && provenanceOk ? 0 : 1;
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
