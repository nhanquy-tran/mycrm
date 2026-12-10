import { readFileSync } from "node:fs";
import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { runExtractBackfillTick } from "@mycrm/api/entity-resolution";
import { extractBackfillJob } from "./jobs";
import { runOnce } from "./worker";

vi.mock("@mycrm/api/entity-resolution", () => ({ runExtractBackfillTick: vi.fn(async () => undefined) }));

describe("worker jobs", () => {
  it("MEM-87 the job list holds extract-backfill", async () => {
    const pool = {} as pg.Pool;
    const ai = { run: vi.fn() } as unknown as AiRouter;
    const report = vi.fn();
    const job = extractBackfillJob({ pool, ai, report });

    expect(job.name).toBe("extract-backfill");
    await job.run();
    expect(runExtractBackfillTick).toHaveBeenCalledTimes(1);
    expect(runExtractBackfillTick).toHaveBeenCalledWith(expect.objectContaining({ pool, ai }));

    // main.ts registers it exactly once
    const main = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
    expect(main.match(/extractBackfillJob\(/g) ?? []).toHaveLength(1);
  });
});

describe("runOnce", () => {
  it("keeps running the other jobs when one fails", async () => {
    const onError = vi.fn();
    const ok = await runOnce(
      [
        { name: "a", run: async () => {} },
        { name: "b", run: async () => { throw new Error("boom"); } },
        { name: "c", run: async () => {} },
      ],
      onError,
    );
    expect(ok).toBe(2);
    expect(onError).toHaveBeenCalledWith("b", expect.any(Error));
  });
});
