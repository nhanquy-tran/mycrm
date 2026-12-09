import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { testing } from "@mycrm/ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memoryExtractTask } from "../src/capabilities/memory/index";
import { loadRecordings, toRecording } from "./replay";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "replay-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("recordings on disk", () => {
  it("SAF-27 a recording stores the fixture key as hash and loads back as the same fixture", async () => {
    const fixture = testing.fixtureFor(memoryExtractTask, "small", { subject: "Hi", snippet: "I am the cfo" }, '{"facts":[]}');
    const stored = toRecording(fixture);
    expect(stored).not.toHaveProperty("key");
    expect(stored.hash).toBe(fixture.key);

    const sub = await mkdtemp(join(dir, "case-"));
    await writeFile(join(sub, "extract.json"), JSON.stringify([stored]));
    expect(await loadRecordings(sub)).toEqual([fixture]);
  });

  it("SAF-27 the shipped recordings hold no key field", async () => {
    const text = await readFile(fileURLToPath(new URL("./recordings/extract.json", import.meta.url)), "utf8");
    const items = JSON.parse(text) as Record<string, unknown>[];
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item).not.toHaveProperty("key");
      expect(item.hash).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});
