import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runEval } from "./eval";
import { loadGolden } from "./golden";
import { checkThresholds } from "./thresholds";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "shipped-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("shipped golden set", () => {
  it("SAF-29 shipped replay meets thresholds and floors", async () => {
    const cases = await loadGolden(here("./golden"));
    const report = await runEval({
      mode: "replay",
      cases,
      recordingsDir: here("./recordings"),
      resultsPath: join(dir, "results.json"),
    });

    expect(report.results.cases).toHaveLength(100);
    const checked = await checkThresholds(report.scores, here("./thresholds.json"));
    expect(checked.failures).toEqual([]);
    expect(checked.ok).toBe(true);
    for (const c of report.results.cases.filter((x) => x.tags.includes("injection"))) {
      expect(c.runs, c.id).toEqual([true]);
    }

    const thresholds = JSON.parse(await readFile(here("./thresholds.json"), "utf8")) as Record<
      string,
      { precision: number; recall: number }
    >;
    expect(thresholds["memory.extract"]?.precision).toBeGreaterThanOrEqual(0.85);
    expect(thresholds["memory.extract"]?.recall).toBeGreaterThanOrEqual(0.75);
  }, 30_000);
});
