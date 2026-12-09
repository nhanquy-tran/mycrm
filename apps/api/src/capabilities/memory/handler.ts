import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { registerHandler, type StoredProposal } from "../decisions";
import { normalizeFact, writeFacts } from "./facts-write";
import { MAX_FACTS, type ExtractedFact } from "./tasks";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FactsPayload = { contactId: string; validFrom: Date; model: string; facts: ExtractedFact[] };

function parsePayload(payload: Record<string, unknown>): FactsPayload {
  const bad = () => new Error("malformed fact proposal");
  const { contactId, validFrom, model, facts } = payload;
  if (typeof contactId !== "string" || !UUID.test(contactId)) throw bad();
  if (typeof validFrom !== "string") throw bad();
  const at = new Date(validFrom);
  if (Number.isNaN(at.getTime())) throw bad();
  if (typeof model !== "string" || model.trim() === "") throw bad();
  if (!Array.isArray(facts) || facts.length < 1 || facts.length > MAX_FACTS) throw bad();
  const clean: ExtractedFact[] = [];
  for (const f of facts as ExtractedFact[]) {
    const n = normalizeFact(f);
    if (!n) throw bad();
    clean.push(n);
  }
  return { contactId, validFrom: at, model, facts: clean };
}

async function currentActor(client: pg.PoolClient): Promise<Actor> {
  const r = await client.query<{ kind: string; id: string }>(
    "select current_setting('app.actor_kind', true) as kind, current_setting('app.actor_id', true) as id",
  );
  const row = r.rows[0];
  if ((row?.kind === "person" || row?.kind === "agent") && UUID.test(row.id)) return { kind: row.kind, id: row.id };
  return { kind: "system", id: null };
}

async function handleFacts(client: pg.PoolClient, proposal: StoredProposal): Promise<void> {
  if (proposal.payload.kind !== "memory.facts") throw new Error("unknown internal_write proposal kind");
  const payload = parsePayload(proposal.payload);
  const source = await client.query<{ source_id: string }>("select source_id from proposals where id = $1", [proposal.id]);
  const sourceId = source.rows[0]?.source_id;
  if (!sourceId) throw new Error("proposal has no source");
  const contact = await client.query("select 1 from contacts where id = $1 and workspace_id = $2", [payload.contactId, proposal.workspaceId]);
  if (contact.rowCount === 0) return;
  await writeFacts(client, {
    workspaceId: proposal.workspaceId,
    contactId: payload.contactId,
    sourceId,
    validFrom: payload.validFrom,
    model: payload.model,
    facts: payload.facts,
    actor: await currentActor(client),
  });
}

/** Registers the `internal_write` approval handler once at start-up; it dispatches on `payload.kind`. */
export function registerFactHandler(): void {
  registerHandler("internal_write", handleFacts);
}
