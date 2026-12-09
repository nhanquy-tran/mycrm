import type pg from "pg";
import type { Actor } from "@mycrm/shared";
import { decryptSecret } from "@mycrm/shared/secrets";
import { withAppRole, withWorkspace } from "../workspaces";
import type { ConnectionStore, MailboxDataFn, PurgeCounts, StoredConnection, Who } from "./types";

type Row = {
  provider: "google";
  account_email: string;
  scopes: string[];
  refresh_token_ciphertext: string;
  status: "active" | "error";
  connected_at: Date;
};

const COLUMNS = "provider, account_email, scopes, refresh_token_ciphertext, status, connected_at";

const toStored = (r: Row): StoredConnection => ({
  provider: r.provider,
  accountEmail: r.account_email,
  scopes: r.scopes,
  refreshTokenCiphertext: r.refresh_token_ciphertext,
  status: r.status,
  connectedAt: r.connected_at,
});

const person = (who: Who): Actor => ({ kind: "person", id: who.userId });

export const tokenAad = (who: Who) => `mailbox-refresh-token:${who.workspaceId}:${who.userId}`;

async function inUser<T>(
  pool: pg.Pool,
  who: Who,
  actor: Actor,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return withWorkspace(
    pool,
    who.workspaceId,
    async (client) => {
      await client.query("select set_config('app.user_id', $1, true)", [who.userId]);
      return fn(client);
    },
    actor,
  );
}

export function createConnectionStore(pool: pg.Pool): ConnectionStore {
  return {
    async get(who) {
      const r = await inUser(pool, who, person(who), (c) =>
        c.query<Row>(`select ${COLUMNS} from mailbox_connections where workspace_id = $1 and user_id = $2 and provider = 'google'`, [
          who.workspaceId,
          who.userId,
        ]),
      );
      return r.rows[0] ? toStored(r.rows[0]) : null;
    },
    async upsert(who, row, purge) {
      await inUser(pool, who, person(who), async (c) => {
        const old = await c.query<{ account_email: string }>(
          "select account_email from mailbox_connections where workspace_id = $1 and user_id = $2 and provider = 'google' for update",
          [who.workspaceId, who.userId],
        );
        await c.query(
          `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
           values ($1, $2, 'google', $3, $4, $5)
           on conflict (workspace_id, user_id, provider) do update
             set account_email = excluded.account_email, scopes = excluded.scopes,
                 refresh_token_ciphertext = excluded.refresh_token_ciphertext, status = 'active', updated_at = now()`,
          [who.workspaceId, who.userId, row.accountEmail, row.scopes, row.refreshTokenCiphertext],
        );
        const oldEmail = old.rows[0]?.account_email;
        if (purge && oldEmail !== undefined && oldEmail !== row.accountEmail) {
          await purgeUnlessShared(c, who.workspaceId, oldEmail, purge);
        }
      });
    },
    async list(who) {
      const r = await inUser(pool, who, person(who), (c) =>
        c.query<Row>(`select ${COLUMNS} from mailbox_connections where workspace_id = $1 and user_id = $2 order by connected_at`, [
          who.workspaceId,
          who.userId,
        ]),
      );
      return r.rows.map(toStored);
    },
    async remove(who, purge) {
      return inUser(pool, who, person(who), async (c) => {
        const r = await c.query<{ account_email: string }>(
          "delete from mailbox_connections where workspace_id = $1 and user_id = $2 and provider = 'google' returning account_email",
          [who.workspaceId, who.userId],
        );
        const email = r.rows[0]?.account_email;
        if (email === undefined) return null;
        if (purge) await purgeUnlessShared(c, who.workspaceId, email, purge);
        return email;
      });
    },
  };
}

async function mailboxEmailInUse(c: pg.PoolClient, workspaceId: string, email: string): Promise<boolean> {
  const r = await c.query<{ in_use: boolean }>("select public.mailbox_email_in_use($1, $2) as in_use", [workspaceId, email]);
  return r.rows[0]?.in_use === true;
}

export const mailboxLockKey = (workspaceId: string, email: string) => `${workspaceId}:${email}`;

// Serialises a disconnect purge with sync writes for one mailbox. The in-use check is a separate statement, so its
// snapshot is taken after the lock is granted and sees a purge that committed while this transaction waited.
export async function lockMailbox(c: pg.PoolClient, workspaceId: string, email: string): Promise<boolean> {
  await c.query("select pg_advisory_xact_lock(hashtextextended($1::text, 0))", [mailboxLockKey(workspaceId, email)]);
  return mailboxEmailInUse(c, workspaceId, email);
}

async function purgeUnlessShared(c: pg.PoolClient, workspaceId: string, email: string, purge: MailboxDataFn): Promise<void> {
  if (await lockMailbox(c, workspaceId, email)) return;
  await purge(c, workspaceId, email);
}

export type MailboxImpact = { accountEmail: string; shared: boolean; counts: PurgeCounts };

export async function readMailboxImpact(
  pool: pg.Pool,
  who: Who,
  impact: MailboxDataFn,
): Promise<MailboxImpact | null> {
  return inUser(pool, who, person(who), async (c) => {
    const r = await c.query<{ account_email: string }>(
      "select account_email from mailbox_connections where workspace_id = $1 and user_id = $2 and provider = 'google'",
      [who.workspaceId, who.userId],
    );
    const email = r.rows[0]?.account_email;
    if (email === undefined) return null;
    // the check sees every member's connection, so take the asker's out inside a savepoint and put it back
    await c.query("savepoint impact_check");
    await c.query("delete from mailbox_connections where workspace_id = $1 and user_id = $2 and provider = 'google'", [
      who.workspaceId,
      who.userId,
    ]);
    const shared = await mailboxEmailInUse(c, who.workspaceId, email);
    await c.query("rollback to savepoint impact_check");
    if (shared) return { accountEmail: email, shared, counts: { calendarEvents: 0, heldMail: 0, syncCursors: 0 } };
    return { accountEmail: email, shared, counts: await impact(c, who.workspaceId, email) };
  });
}

export async function activeConnection(pool: pg.Pool, who: Who): Promise<{ id: string; accountEmail: string } | null> {
  const r = await inUser(pool, who, person(who), (c) =>
    c.query<{ id: string; account_email: string }>(
      "select id, account_email from mailbox_connections where workspace_id = $1 and user_id = $2 and provider = 'google' and status = 'active'",
      [who.workspaceId, who.userId],
    ),
  );
  const row = r.rows[0];
  return row ? { id: row.id, accountEmail: row.account_email } : null;
}

export type SyncTargetRow = { workspaceId: string; userId: string; accountEmail: string };

export async function listSyncTargets(pool: pg.Pool): Promise<SyncTargetRow[]> {
  const r = await withAppRole(pool, (c) =>
    c.query<{ workspace_id: string; user_id: string; account_email: string }>(
      "select workspace_id, user_id, account_email from public.list_sync_targets()",
    ),
  );
  return r.rows.map((x) => ({ workspaceId: x.workspace_id, userId: x.user_id, accountEmail: x.account_email }));
}

export async function readRefreshToken(
  deps: { pool: pg.Pool; encryptionKey: Buffer },
  who: Who,
  actor: Actor = { kind: "system", id: null },
): Promise<string> {
  const outcome = await inUser(deps.pool, who, actor, async (c) => {
    const r = await c.query<{ refresh_token_ciphertext: string }>(
      "select refresh_token_ciphertext from mailbox_connections where workspace_id = $1 and user_id = $2 and provider = 'google'",
      [who.workspaceId, who.userId],
    );
    const stored = r.rows[0]?.refresh_token_ciphertext;
    if (stored === undefined) return { kind: "missing" as const };
    try {
      return { kind: "ok" as const, token: decryptSecret(deps.encryptionKey, stored, tokenAad(who)) };
    } catch {
      await c.query(
        "update mailbox_connections set status = 'error', updated_at = now() where workspace_id = $1 and user_id = $2 and provider = 'google'",
        [who.workspaceId, who.userId],
      );
      return { kind: "undecryptable" as const };
    }
  });
  if (outcome.kind === "ok") return outcome.token;
  throw new Error(outcome.kind === "missing" ? "no mailbox connection" : "mailbox token cannot be decrypted");
}
