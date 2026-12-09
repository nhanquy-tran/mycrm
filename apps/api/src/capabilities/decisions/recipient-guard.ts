import type pg from "pg";
import type { Actor, RecipientGuardInput, RecipientGuardResult, VerifiedRecipients } from "@mycrm/shared";

export type RecipientGuardDeps = {
  contactEmails: (client: pg.PoolClient, emails: string[]) => Promise<string[]>;
  recordRefusedSend: (workspaceId: string, actor: Actor, reason: string) => Promise<void>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+$/;
const MAX_RECIPIENTS = 5;

const count = (text: string, ch: string): number => text.split(ch).length - 1;

/** The single address reader: `addr` or `Name <addr>`, returned lower-cased, or null when malformed. */
export function parseMailbox(entry: unknown): string | null {
  if (typeof entry !== "string") return null;
  if (/[\r\n,;]/.test(entry)) return null;
  const text = entry.trim();
  if (text === "") return null;
  let address = text;
  if (text.includes("<") || text.includes(">")) {
    if (count(text, "<") !== 1 || count(text, ">") !== 1 || !text.endsWith(">")) return null;
    const open = text.indexOf("<");
    if (open > text.length - 2 || text.slice(0, open).includes("@")) return null;
    address = text.slice(open + 1, -1).trim();
  }
  return ADDRESS.test(address) ? address.toLowerCase() : null;
}

function validActor(actor: unknown): actor is Actor {
  if (typeof actor !== "object" || actor === null) return false;
  const { kind, id } = actor as { kind?: unknown; id?: unknown };
  if (kind === "system") return id === null;
  return (kind === "person" || kind === "agent") && typeof id === "string" && UUID.test(id);
}

const fail = (error: "invalid_request" | "recipient_not_contact" | "unavailable"): RecipientGuardResult => ({ ok: false, error });

export async function guardRecipients(
  client: pg.PoolClient,
  input: RecipientGuardInput,
  deps: RecipientGuardDeps,
): Promise<RecipientGuardResult> {
  if (!input || !validActor(input.actor)) return fail("invalid_request");
  const lists = [input.to, input.cc, input.bcc];
  if (!lists.every(Array.isArray)) return fail("invalid_request");
  const addresses = new Set<string>();
  for (const entry of lists.flat()) {
    const address = parseMailbox(entry);
    if (address === null) return fail("invalid_request");
    addresses.add(address);
  }
  if (addresses.size < 1 || addresses.size > MAX_RECIPIENTS) return fail("invalid_request");
  const wanted = [...addresses];

  try {
    const workspace = await client.query<{ id: string | null }>("select nullif(current_setting('app.workspace_id', true), '') as id");
    const workspaceId = workspace.rows[0]?.id;
    if (!workspaceId) return fail("unavailable");

    const known = new Set((await deps.contactEmails(client, wanted)).map((e) => e.trim().toLowerCase()));
    if (wanted.every((a) => known.has(a))) return { ok: true, recipients: wanted as VerifiedRecipients };

    await deps.recordRefusedSend(workspaceId, input.actor, "recipient_not_contact");
    return fail("recipient_not_contact");
  } catch {
    return fail("unavailable");
  }
}
