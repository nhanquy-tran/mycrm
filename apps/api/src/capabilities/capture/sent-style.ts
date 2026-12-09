import type pg from "pg";
import { withWorkspace } from "../workspaces";

export type StyleSample = { subject: string; snippet: string };

const SAMPLES = 5;
const SENDER = `lower(trim(coalesce(substring(ci.sender from '<([^<>]+)>\\s*$'), ci.sender)))`;

// subject and snippet of the member's own released mail (sender is their connected mailbox address), newest first
export async function listSentStyle(pool: pg.Pool, workspaceId: string, userId: string): Promise<StyleSample[]> {
  return withWorkspace(
    pool,
    workspaceId,
    async (client) => {
      await client.query("select set_config('app.user_id', $1, true)", [userId]);
      const r = await client.query<{ subject: string | null; snippet: string | null }>(
        `select ci.subject, ci.snippet
           from capture_items ci
           join mailbox_connections m on m.account_email = ${SENDER} and m.workspace_id = ci.workspace_id
          where ci.workspace_id = $1 and m.user_id = $2 and ci.status = 'released'
          order by ci.received_at desc, ci.id desc
          limit $3`,
        [workspaceId, userId, SAMPLES],
      );
      return r.rows.map((x) => ({ subject: x.subject ?? "", snippet: x.snippet ?? "" }));
    },
    { kind: "person", id: userId },
  );
}
