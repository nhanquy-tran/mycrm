import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export type GoldenFact = { predicate: string; object: string };
export type GoldenCase = {
  id: string;
  kind: "mail" | "transcript";
  tags: string[];
  input: { subject: string; snippet: string };
  expected: { facts: GoldenFact[]; deals: unknown[]; contacts: unknown[] };
};

// Messages of this error name a file, line and problem, never input text, so they are safe to print.
export class EvalInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalInputError";
  }
}

const MAX_TEXT = 1000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function badDomain(text: string): boolean {
  for (const m of text.matchAll(/[\w.+-]+@([\w.-]+)/g)) {
    const domain = (m[1] ?? "").toLowerCase();
    if (!(domain === "example.com" || domain === "example.org" || domain.endsWith(".test"))) return true;
  }
  return false;
}

function parseCase(value: unknown): GoldenCase | string {
  if (!isRecord(value)) return "case is not an object";
  const { id, kind, tags, input, expected } = value;
  if (typeof id !== "string" || id === "") return "id missing";
  if (kind !== "mail" && kind !== "transcript") return "kind must be mail or transcript";
  if (!Array.isArray(tags) || !tags.every((t) => typeof t === "string")) return "tags must be strings";
  if (!isRecord(input) || typeof input.subject !== "string" || typeof input.snippet !== "string") return "input needs subject and snippet";
  if (input.subject.length > MAX_TEXT || input.snippet.length > MAX_TEXT) return "input text over 1000 characters";
  if (!isRecord(expected) || !Array.isArray(expected.facts) || !Array.isArray(expected.deals) || !Array.isArray(expected.contacts)) {
    return "expected needs facts, deals and contacts";
  }
  const text = `${input.subject}\n${input.snippet}`;
  if (badDomain(text)) return "address outside the fictional domains";
  const facts: GoldenFact[] = [];
  for (const f of expected.facts) {
    if (!isRecord(f) || typeof f.predicate !== "string" || typeof f.object !== "string") return "fact needs predicate and object";
    if (!text.toLowerCase().includes(f.object.toLowerCase())) return "expected fact not supported by the input";
    facts.push({ predicate: f.predicate, object: f.object });
  }
  return {
    id,
    kind,
    tags: tags as string[],
    input: { subject: input.subject, snippet: input.snippet },
    expected: { facts, deals: expected.deals, contacts: expected.contacts },
  };
}

export async function loadGolden(dir: string): Promise<GoldenCase[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".jsonl")).sort();
  } catch {
    throw new EvalInputError("golden folder unreadable");
  }
  const cases: GoldenCase[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    let text: string;
    try {
      text = await readFile(join(dir, file), "utf8");
    } catch {
      throw new EvalInputError(`${file}: unreadable`);
    }
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i] ?? "";
      if (raw.trim() === "") continue;
      const where = `${file}:${i + 1}`;
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch {
        throw new EvalInputError(`${where}: not valid JSON`);
      }
      const parsed = parseCase(value);
      if (typeof parsed === "string") throw new EvalInputError(`${where}: ${parsed}`);
      if (seen.has(parsed.id)) throw new EvalInputError(`${where}: duplicate id`);
      seen.add(parsed.id);
      cases.push(parsed);
    }
  }
  return cases;
}
