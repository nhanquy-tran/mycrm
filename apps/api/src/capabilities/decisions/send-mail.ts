import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Actor, ProposalSourceType } from "@mycrm/shared";
import { admit } from "./admit";
import { guardRecipients } from "./recipient-guard";
import { createProposal, StaleProposalError, type ProposalHandler } from "./proposals";

export type SendMailInput = {
  fromUserId: string;
  to: string[];
  subject: string;
  body: string;
  evidence: { sourceType: ProposalSourceType; sourceId: string; evidenceQuote: string };
};

export type SendMailError = "invalid_request" | "scope_missing" | "recipient_not_contact" | "refused" | "unavailable";

export type SendMailResult = { ok: true; proposalId: string } | { ok: false; error: SendMailError };

export type SendMailDeps = {
  hasScope: (client: pg.PoolClient, userId: string, scope: string) => Promise<boolean>;
  contactEmails: (client: pg.PoolClient, emails: string[]) => Promise<string[]>;
  recordRefusedSend: (workspaceId: string, actor: Actor, reason: string) => Promise<void>;
};

export type ProposeSendMail = (client: pg.PoolClient, input: SendMailInput, deps: SendMailDeps) => Promise<SendMailResult>;

const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const PREVIEW = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LINE_BREAK = /[\r\n]/;

const fail = (error: SendMailError): SendMailResult => ({ ok: false, error });

type Valid = { subject: string; body: string; sourceId: string; quote: string };

const ALLOWED_KEYS = new Set(["fromUserId", "to", "subject", "body", "evidence"]);

function validate(input: SendMailInput): Valid | null {
  if (Object.keys(input).some((k) => !ALLOWED_KEYS.has(k))) return null;
  if (!Array.isArray(input.to)) return null;
  if (typeof input.subject !== "string" || typeof input.body !== "string") return null;
  const subject = input.subject.trim();
  if (subject.length < 1 || subject.length > 200 || LINE_BREAK.test(subject)) return null;
  if (input.body.trim() === "" || input.body.length > 20000) return null;
  const { sourceType, sourceId, evidenceQuote } = input.evidence;
  const quote = evidenceQuote.trim();
  if (!sourceId.trim() || !quote) return null;
  if (sourceType === "instruction" && (!UUID.test(sourceId) || quote.length > 500)) return null;
  return { subject, body: input.body, sourceId, quote };
}

const summaryOf = (v: Valid, to: string[]): string =>
  `Send email to ${to.join(", ")}\nSubject: ${v.subject}\n${v.body.slice(0, PREVIEW)}${v.body.length > PREVIEW ? "…" : ""}`;

async function currentActor(client: pg.PoolClient): Promise<Actor> {
  const r = await client.query<{ kind: string | null; id: string | null }>(
    "select nullif(current_setting('app.actor_kind', true), '') as kind, nullif(current_setting('app.actor_id', true), '') as id",
  );
  const kind = r.rows[0]?.kind;
  const id = r.rows[0]?.id ?? null;
  if (kind === "person" || kind === "agent") return { kind, id };
  return { kind: "system", id: null };
}

export const proposeSendMail: ProposeSendMail = async (client, input, deps) => {
  const valid = validate(input);
  if (!valid) return fail("invalid_request");
  try {
    const actor = await currentActor(client);
    if (actor.kind === "person" && actor.id !== input.fromUserId) return fail("invalid_request");

    if (!(await deps.hasScope(client, input.fromUserId, SEND_SCOPE))) return fail("scope_missing");
    const guarded = await guardRecipients(client, { to: input.to, cc: [], bcc: [], actor }, deps);
    if (!guarded.ok) return fail(guarded.error);
    const to: string[] = guarded.recipients;

    const workspace = await client.query<{ id: string | null }>("select nullif(current_setting('app.workspace_id', true), '') as id");
    const workspaceId = workspace.rows[0]?.id;
    if (!workspaceId) return fail("unavailable");
    const admission = await admit(client, { workspaceId, actor, actionClass: "external_send" });
    if (admission.decision === "refuse") return fail("refused");

    const outboxId = randomUUID();
    await client.query("savepoint send_mail_propose");
    try {
      const proposal = await createProposal(client, {
        actionClass: "external_send",
        payload: { kind: "send-mail", outboxId },
        summary: summaryOf(valid, to),
        sourceType: input.evidence.sourceType,
        sourceId: valid.sourceId,
        evidenceQuote: valid.quote,
      });
      await client.query(
        `insert into outbound_mail (id, workspace_id, proposal_id, from_user_id, to_emails, subject, body)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [outboxId, workspaceId, proposal.id, input.fromUserId, to, valid.subject, valid.body],
      );
      await client.query("release savepoint send_mail_propose");
      return { ok: true, proposalId: proposal.id };
    } catch (err) {
      await client.query("rollback to savepoint send_mail_propose");
      throw err;
    }
  } catch {
    return fail("unavailable");
  }
};

export const sendMailHandler =
  (deps: SendMailDeps): ProposalHandler =>
  async (client, proposal) => {
    const kind = proposal.payload.kind;
    if (kind !== "send-mail") throw new Error("unknown external_send kind");
    const outboxId = proposal.payload.outboxId;
    if (typeof outboxId !== "string") throw new Error("send-mail payload has no outbox id");

    const found = await client.query<{ from_user_id: string | null; to_emails: string[]; decided_by: string | null }>(
      `select o.from_user_id, o.to_emails, p.decided_by
       from outbound_mail o join proposals p on p.id = o.proposal_id and p.workspace_id = o.workspace_id
       where o.id = $1 and o.proposal_id = $2 and o.status = 'awaiting'
       for update of o`,
      [outboxId, proposal.id],
    );
    const row = found.rows[0];
    if (!row) throw new Error("outbound mail row not found");

    if (!row.from_user_id || !row.decided_by || row.from_user_id !== row.decided_by) throw new StaleProposalError("sender-not-approver");
    if (!(await deps.hasScope(client, row.from_user_id, SEND_SCOPE))) throw new StaleProposalError("scope-missing");
    const guarded = await guardRecipients(client, { to: row.to_emails, cc: [], bcc: [], actor: { kind: "person", id: row.decided_by } }, deps);
    if (!guarded.ok) {
      if (guarded.error === "recipient_not_contact") throw new StaleProposalError("recipient-unknown");
      throw new Error(`recipient check failed: ${guarded.error}`);
    }

    const queued = await client.query(
      "update outbound_mail set status = 'queued', queued_at = now() where id = $1 and proposal_id = $2 and status = 'awaiting'",
      [outboxId, proposal.id],
    );
    if (queued.rowCount !== 1) throw new Error("outbound mail row was not queued");
  };
