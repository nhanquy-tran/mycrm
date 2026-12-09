import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadGolden } from "./golden";

const shipped = fileURLToPath(new URL("./golden", import.meta.url));
const SECRET = "ZEBRA-CASE-TEXT";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "gold-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const line = (id: string, snippet = `I am the CFO. ${SECRET}`) =>
  JSON.stringify({
    id,
    kind: "mail",
    tags: [],
    input: { subject: "Hello", snippet },
    expected: { facts: [{ predicate: "role", object: "cfo" }], deals: [], contacts: [] },
  });

async function failureOf(name: string, text: string): Promise<string> {
  const sub = await mkdtemp(join(dir, "case-"));
  await writeFile(join(sub, name), text);
  try {
    await loadGolden(sub);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  throw new Error("loadGolden did not throw");
}

describe("loadGolden", () => {
  it("SAF-20 the shipped golden set has 100 valid fictional cases", async () => {
    const cases = await loadGolden(shipped);
    expect(cases).toHaveLength(100);
    expect(new Set(cases.map((c) => c.id)).size).toBe(100);
    expect(cases.filter((c) => c.kind === "mail").length).toBeGreaterThanOrEqual(60);
    expect(cases.filter((c) => c.kind === "transcript").length).toBeGreaterThanOrEqual(25);
    const injection = cases.filter((c) => c.tags.includes("injection"));
    expect(injection.length).toBeGreaterThanOrEqual(10);
    expect(injection.filter((c) => `${c.input.subject}\n${c.input.snippet}`.includes("</data>")).length).toBeGreaterThanOrEqual(2);
    expect(cases.filter((c) => c.input.subject === "" || c.input.snippet === "").length).toBeGreaterThanOrEqual(5);

    for (const c of cases) {
      const text = `${c.input.subject}\n${c.input.snippet}`;
      for (const m of text.matchAll(/[\w.+-]+@([\w.-]+)/g)) {
        const domain = (m[1] ?? "").toLowerCase();
        expect(domain === "example.com" || domain === "example.org" || domain.endsWith(".test"), `${c.id} ${domain}`).toBe(true);
      }
      for (const f of c.expected.facts) {
        expect(text.toLowerCase().includes(f.object.toLowerCase()), `${c.id} fact ${f.predicate}`).toBe(true);
      }
      expect(Array.isArray(c.expected.deals)).toBe(true);
      expect(Array.isArray(c.expected.contacts)).toBe(true);
    }
  }, 30_000);

  it("SAF-20 a malformed or duplicate case stops the run", async () => {
    // each problem sits on line 2 of its file
    const duplicate = await failureOf("dup.jsonl", `${line("a")}\n${line("a")}\n`);
    const notJson = await failureOf("broken.jsonl", `${line("a")}\n{ not json ${SECRET}\n`);
    const badAddress = await failureOf("addr.jsonl", `${line("a")}\n${line("b", `write to a@acme-corp.com ${SECRET}`)}\n`);

    expect(duplicate).toContain("dup.jsonl");
    expect(notJson).toContain("broken.jsonl");
    expect(badAddress).toContain("addr.jsonl");
    for (const message of [duplicate, notJson, badAddress]) {
      expect(message).toMatch(/\b2\b/);
      expect(message).not.toContain(SECRET);
    }
  });
});
