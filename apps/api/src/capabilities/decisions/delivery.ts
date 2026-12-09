import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { withAppRole, withWorkspace } from "../workspaces";
import { guardRecipients, type RecipientGuardDeps } from "./recipient-guard";
import type { GmailSender } from "./gmail-sender";

export type DeliveryDeps = {
  sender: GmailSender;
  hasScope: (client: pg.PoolClient, userId: string, scope: string) => Promise<boolean>;
  contactLookup: RecipientGuardDeps;
  report?: ((line: string) => void) | undefined;
};

export type DeliveryTickDeps = Omit<DeliveryDeps, "sender"> & { sender?: GmailSender | undefined };

const SYSTEM: Actor = { kind: "system", id: null };
const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const BATCH = 20;

type QueuedRow = { id: string; from_user_id: string | null };

class GuardUnavailable extends Error {}

async function fail(client: pg.PoolClient, id: string, from: "queued" | "sending", code: string): Promise<void> {
  await client.query(
    `update outbound_mail set status = 'failed', error_code = $2, finished_at = now() where id = $1 and status = '${from}'`,
    [id, code],
  );
}

export async function deliverQueued(pool: pg.Pool, workspaceId: string, deps: DeliveryDeps): Promise<void> {
  const queued = await withWorkspace(
    pool,
    workspaceId,
    (c) =>
      c.query<QueuedRow>(
        `select id, from_user_id from outbound_mail where status = 'queued' order by queued_at, id limit ${BATCH}`,
      ),
    SYSTEM,
  );

  for (const row of queued.rows) {
    const userId = row.from_user_id;
    if (userId === null) {
      await withWorkspace(pool, workspaceId, (c) => fail(c, row.id, "queued", "scope-missing"), SYSTEM);
      continue;
    }

    let allowed: boolean;
    try {
      allowed = await withWorkspace(pool, workspaceId, (c) => deps.hasScope(c, userId, SEND_SCOPE), SYSTEM);
    } catch {
      continue;
    }
    if (!allowed) {
      await withWorkspace(pool, workspaceId, (c) => fail(c, row.id, "queued", "scope-missing"), SYSTEM);
      continue;
    }

    type Claimed = { skip: true } | { skip: false; to: Parameters<GmailSender["send"]>[0]["to"]; subject: string; body: string };
    let claimed: Claimed;
    try {
      claimed = await withWorkspace(
        pool,
        workspaceId,
        async (c): Promise<Claimed> => {
          const got = await c.query<{ to_emails: string[]; subject: string; body: string }>(
            `update outbound_mail set status = 'sending', attempts = attempts + 1
              where id = $1 and status = 'queued' returning to_emails, subject, body`,
            [row.id],
          );
          const mail = got.rows[0];
          if (!mail) return { skip: true };
          const verdict = await guardRecipients(c, { to: mail.to_emails, cc: [], bcc: [], actor: SYSTEM }, deps.contactLookup);
          if (verdict.ok) return { skip: false, to: verdict.recipients, subject: mail.subject, body: mail.body };
          if (verdict.error === "unavailable") throw new GuardUnavailable();
          await fail(c, row.id, "sending", verdict.error === "recipient_not_contact" ? "recipient-unknown" : "invalid-message");
          return { skip: true };
        },
        SYSTEM,
      );
    } catch {
      continue;
    }
    if (claimed.skip) continue;

    const result = await deps.sender.send({ workspaceId, userId, to: claimed.to, subject: claimed.subject, body: claimed.body });
    try {
      await withWorkspace(
        pool,
        workspaceId,
        async (c) => {
          if (result.ok) {
            await c.query(
              "update outbound_mail set status = 'sent', sent_at = now(), finished_at = now() where id = $1 and status = 'sending'",
              [row.id],
            );
          } else {
            await fail(c, row.id, "sending", result.code);
          }
        },
        SYSTEM,
      );
    } catch {
      // the row stays 'sending' and is never retried; it closes as abandoned
      deps.report?.(`outbound-mail: could not mark a sent row in workspace ${workspaceId}`);
    }
  }
}

export async function maintainOutbox(client: pg.PoolClient): Promise<void> {
  await client.query(
    `update proposals set status = 'rejected', reject_reason = 'expired', decided_at = now(), decided_by = null
      where status = 'pending' and action_class = 'external_send' and payload->>'kind' = 'send-mail'
        and created_at < now() - interval '30 days'`,
  );
  await client.query(
    `update outbound_mail set status = 'failed', error_code = 'not-approved', finished_at = now()
      where status = 'awaiting'
        and exists (select 1 from proposals p where p.id = outbound_mail.proposal_id and p.status = 'rejected')`,
  );
  await client.query(
    `update outbound_mail set status = 'failed', error_code = 'abandoned', finished_at = now()
      where status in ('queued', 'sending') and queued_at < now() - interval '7 days'`,
  );
  await client.query("select public.redact_decided_send_proposals('30 days'::interval) as redacted");
  await client.query(
    `update outbound_mail set subject = null, body = null
      where status in ('sent', 'failed') and finished_at < now() - interval '30 days'
        and (subject is not null or body is not null)
        and exists (select 1 from proposals p where p.id = outbound_mail.proposal_id
                      and p.summary = 'Send email (text removed after 30 days)')`,
  );
}

export async function runDeliveryTick(pool: pg.Pool, deps: DeliveryTickDeps): Promise<void> {
  const log = (line: string) => (deps.report ?? ((l: string) => console.error(l)))(line);
  const listed = await withAppRole(pool, (c) => c.query<{ id: string }>("select public.list_outbound_mail_workspaces() as id"), SYSTEM);
  const { sender } = deps;
  for (const { id } of listed.rows) {
    try {
      await withWorkspace(pool, id, (c) => maintainOutbox(c), SYSTEM);
      if (sender) await deliverQueued(pool, id, { ...deps, sender });
    } catch {
      log(`outbound-mail: workspace ${id} failed`);
    }
  }
}
