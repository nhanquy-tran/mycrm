import type pg from "pg";
import type { ActionClass, ProposalSourceType, ProposalStatus } from "@mycrm/shared";

export type ProposalInput = {
  actionClass: ActionClass;
  payload: Record<string, unknown>;
  summary: string;
  sourceType: ProposalSourceType;
  sourceId: string;
  evidenceQuote: string;
  dedupeKey?: string;
};

export type StoredProposal = {
  id: string;
  workspaceId: string;
  actionClass: ActionClass;
  payload: Record<string, unknown>;
  status: ProposalStatus;
};

export type ProposalHandler = (client: pg.PoolClient, proposal: StoredProposal) => Promise<void> | Promise<{ inverse: Record<string, unknown> }>;

const REASON_CODE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INSTRUCTION_MAX = 500;

/** Thrown by a handler when the world changed since the proposal was made; the code is a short kebab-case string, never mail text. */
export class StaleProposalError extends Error {
  readonly code: string;
  constructor(code: string) {
    if (typeof code !== "string" || code.length > 64 || !REASON_CODE.test(code)) {
      throw new TypeError("stale code must be short kebab-case");
    }
    super(code);
    this.name = "StaleProposalError";
    this.code = code;
  }
}

type Row = { id: string; workspace_id: string; action_class: ActionClass; payload: Record<string, unknown>; status: ProposalStatus };

export const toStored = (r: Row): StoredProposal => ({
  id: r.id,
  workspaceId: r.workspace_id,
  actionClass: r.action_class,
  payload: r.payload,
  status: r.status,
});

const COLUMNS = "id, workspace_id, action_class, payload, status";

function checkInput(input: ProposalInput): { summary: string; quote: string } {
  const summary = input.summary.trim();
  const quote = input.evidenceQuote.trim();
  if (!summary) throw new Error("a proposal needs a summary");
  if (!input.sourceId.trim()) throw new Error("a proposal needs an evidence source");
  if (!quote) throw new Error("a proposal needs an evidence quote");
  if (input.sourceType === "instruction") {
    if (!UUID.test(input.sourceId)) throw new Error("an instruction source id must be a uuid");
    if (quote.length > INSTRUCTION_MAX) throw new Error("an instruction quote is at most 500 characters");
  }
  return { summary, quote };
}

/** Stores a proposal on the caller's workspace transaction, once per dedupe key. `pending` unless an inverse makes it a done record. */
export async function storeProposal(
  client: Pick<pg.PoolClient, "query">,
  input: ProposalInput,
  done: { inverse: Record<string, unknown> } | null,
): Promise<StoredProposal> {
  const { summary, quote } = checkInput(input);
  const dedupeKey = input.dedupeKey ?? null;
  const inserted = await client.query<Row>(
    `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote, dedupe_key, status, inverse)
     values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1, $2, $3, $4, $5, $6, $7, $8, $9)
     on conflict (workspace_id, dedupe_key) do nothing
     returning ${COLUMNS}`,
    [
      input.actionClass,
      JSON.stringify(input.payload),
      summary,
      input.sourceType,
      input.sourceId,
      quote,
      dedupeKey,
      done ? "done" : "pending",
      done ? JSON.stringify(done.inverse) : null,
    ],
  );
  const created = inserted.rows[0];
  if (created) return toStored(created);
  const existing = await client.query<Row>(`select ${COLUMNS} from proposals where dedupe_key = $1`, [dedupeKey]);
  const found = existing.rows[0];
  if (!found) throw new Error("proposal was not stored");
  return toStored(found);
}

/** Stores a pending proposal on the caller's workspace transaction. The caller got `propose` from `admit` first. */
export const createProposal = (client: Pick<pg.PoolClient, "query">, input: ProposalInput): Promise<StoredProposal> =>
  storeProposal(client, input, null);

const handlers = new Map<ActionClass, ProposalHandler>();

/**
 * Registers the one handler for an action class, at start-up; a second registration throws.
 * When several items share a class (for example `settings`), the handler dispatches on `payload.kind` and throws on an unknown kind.
 * Contract: a handler writes only through the passed client and never calls a provider, sends mail or causes any other outward
 * effect itself. An outward effect is an outbox row written on that client, performed after commit by the owning capability's
 * worker. Throw `StaleProposalError` when the proposal is stale.
 */
export function registerHandler(actionClass: ActionClass, handler: ProposalHandler): void {
  if (handlers.has(actionClass)) throw new Error(`a handler is already registered for ${actionClass}`);
  handlers.set(actionClass, handler);
}

export const handlerFor = (actionClass: ActionClass): ProposalHandler | undefined => handlers.get(actionClass);
