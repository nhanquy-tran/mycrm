import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createFakeProvider, fixtureKey, type Fixture, type ModelProvider, type ProviderRequest } from "@mycrm/ai";
import { EvalInputError } from "./golden";

type Reply = Awaited<ReturnType<ModelProvider["complete"]>>;

export type Observed = {
  provider: ModelProvider;
  requests: ProviderRequest[];
  missingKey: () => string | null;
  lastReply: () => Reply | null;
  lastKey: () => string | null;
  reset: () => void;
};

// Wraps a provider to keep what the router sent it; with `known` it also notes the key of a request that has no recording.
export function observe(inner: ModelProvider, known?: Set<string>): Observed {
  const requests: ProviderRequest[] = [];
  let missing: string | null = null;
  let reply: Reply | null = null;
  let last: string | null = null;
  const provider: ModelProvider = {
    id: inner.id,
    host: inner.host,
    modelFor: (tier) => inner.modelFor(tier),
    complete: async (req) => {
      requests.push(req);
      if (known) {
        const key = fixtureKey({
          task: req.task,
          model: req.model,
          system: req.system,
          user: req.user,
          ...(req.delimiter ? { delimiter: req.delimiter } : {}),
        });
        last = key;
        if (!known.has(key)) missing = key;
      }
      reply = await inner.complete(req);
      return reply;
    },
  };
  return {
    provider,
    requests,
    missingKey: () => missing,
    lastReply: () => reply,
    lastKey: () => last,
    reset: () => {
      requests.length = 0;
      missing = null;
      reply = null;
      last = null;
    },
  };
}

export function replayProvider(fixtures: Fixture[], taskName: string): Observed {
  const fake = createFakeProvider({ fixtures: { [taskName]: fixtures } });
  return observe(fake, new Set(fixtures.map((f) => f.key)));
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export type Provenance =
  | { provenance: "model"; provider: string; model: string; recordedAt: string }
  | { provenance: "hand-written" }
  | { provenance: "simulated-attack" };
export type ProvenanceKind = Provenance["provenance"];

export const HAND_WRITTEN: Provenance = { provenance: "hand-written" };

export type Recording = { hash: string; text: string; usage: Fixture["usage"] } & Provenance;
export type LoadedRecording = { fixture: Fixture; source: Provenance };

// On disk the fixture key is stored as `hash`: secret scanners flag a `key` field holding 64 hex chars.
export const toRecording = (f: Fixture, source: Provenance = HAND_WRITTEN): Recording => ({
  hash: f.key,
  text: f.text,
  usage: f.usage,
  ...source,
});

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

// A file written before provenance existed counts as hand-written: it can never pass as a model recording.
function asProvenance(f: Record<string, unknown>): Provenance | null {
  switch (f.provenance) {
    case undefined:
    case "hand-written":
      return HAND_WRITTEN;
    case "simulated-attack":
      return { provenance: "simulated-attack" };
    case "model":
      if (!nonEmpty(f.provider) || !nonEmpty(f.model) || !nonEmpty(f.recordedAt)) return null;
      if (Number.isNaN(Date.parse(f.recordedAt))) return null;
      return { provenance: "model", provider: f.provider, model: f.model, recordedAt: f.recordedAt };
    default:
      return null;
  }
}

function asLoaded(value: unknown): LoadedRecording | null {
  if (typeof value !== "object" || value === null) return null;
  const f = value as Record<string, unknown>;
  const u = f.usage as Record<string, unknown> | null | undefined;
  if (typeof f.hash !== "string" || typeof f.text !== "string" || typeof u !== "object" || u === null) return null;
  if (![u.inputTokens, u.outputTokens, u.cacheReadTokens, u.cacheWriteTokens].every(isCount)) return null;
  const source = asProvenance(f);
  if (!source) return null;
  return { fixture: { key: f.hash, text: f.text, usage: f.usage as Fixture["usage"] }, source };
}

export async function readRecordings(dir: string): Promise<LoadedRecording[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  } catch {
    throw new EvalInputError("recordings folder unreadable");
  }
  const out: LoadedRecording[] = [];
  for (const file of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(join(dir, file), "utf8"));
    } catch {
      throw new EvalInputError(`${file}: unreadable or not valid JSON`);
    }
    if (!Array.isArray(parsed)) throw new EvalInputError(`${file}: not a list of recordings`);
    for (const item of parsed) {
      const loaded = asLoaded(item);
      if (!loaded) throw new EvalInputError(`${file}: invalid recording`);
      out.push(loaded);
    }
  }
  return out;
}

export async function loadRecordings(dir: string): Promise<Fixture[]> {
  return (await readRecordings(dir)).map((r) => r.fixture);
}
