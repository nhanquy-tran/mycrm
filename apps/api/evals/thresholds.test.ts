import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkThresholds } from "./thresholds";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "thr-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const score = (precision: number, recall: number) => ({ "memory.extract": { precision, recall } });

describe("checkThresholds", () => {
  it("SAF-23 a drop below a threshold fails and names the metric", async () => {
    const file = join(dir, "t.json");
    await writeFile(file, JSON.stringify({ "memory.extract": { precision: 0.9, recall: 0.8 } }));

    const pass = await checkThresholds(score(0.95, 0.85), file);
    expect(pass.ok).toBe(true);

    const lowP = await checkThresholds(score(0.89, 0.85), file);
    expect(lowP.ok).toBe(false);
    expect(lowP.failures.join("\n")).toContain("memory.extract precision");
    expect(lowP.failures.join("\n")).not.toContain("memory.extract recall");

    const lowR = await checkThresholds(score(0.95, 0.79), file);
    expect(lowR.ok).toBe(false);
    expect(lowR.failures.join("\n")).toContain("memory.extract recall");
    expect(lowR.failures.join("\n")).not.toContain("memory.extract precision");
  });

  it("SAF-23 missing or malformed thresholds fail closed", async () => {
    const bad = join(dir, "bad.json");
    await writeFile(bad, "{ not json");
    const other = join(dir, "other.json");
    await writeFile(other, JSON.stringify({ "other.task": { precision: 0.1, recall: 0.1 } }));

    for (const file of [join(dir, "absent.json"), bad, other]) {
      const r = await checkThresholds(score(1, 1), file);
      expect(r.ok).toBe(false);
      expect(r.failures.length).toBeGreaterThan(0);
    }
  });
});
