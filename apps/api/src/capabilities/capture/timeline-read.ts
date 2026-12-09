import type pg from "pg";
import type { TimelineEntryView } from "@mycrm/shared";
import { withWorkspace } from "../workspaces";

export type MailBefore = { at: string; kind: string; id: string };

// normalises a sender: the part inside <...> when there is a display name, else the trimmed value
const SENDER = `lower(trim(coalesce(substring(sender from '<([^<>]+)>\\s*$'), sender)))`;
const AT = `(received_at at time zone 'UTC')`;

// released mail whose sender address is one of `addresses` (already lower-cased), newest first by (at, kind, id)
export async function listReleasedMail(
  pool: pg.Pool,
  workspaceId: string,
  addresses: string[],
  before: MailBefore | null,
  limit: number,
): Promise<TimelineEntryView[]> {
  if (addresses.length === 0) return [];
  const params: unknown[] = [workspaceId, addresses];
  let keyset = "";
  if (before) {
    params.push(before.at);
    const at = `$${params.length}::timestamp`;
    if (before.kind === "mail") {
      params.push(before.id);
      keyset = `and (${AT} < ${at} or (${AT} = ${at} and id::text collate "C" < $${params.length}::text))`;
    } else {
      keyset = before.kind > "mail" ? `and ${AT} <= ${at}` : `and ${AT} < ${at}`;
    }
  }
  params.push(limit);
  const sql = `select id::text as id, sender, subject, snippet,
                      to_char(${AT}, 'YYYY-MM-DD"T"HH24:MI:SS.US') as at
               from capture_items
               where workspace_id = $1 and status = 'released' and ${SENDER} = any($2::text[]) ${keyset}
               order by ${AT} desc, id::text collate "C" desc
               limit $${params.length}`;
  const rows = await withWorkspace(
    pool,
    workspaceId,
    async (c) =>
      (await c.query(sql, params)).rows as {
        id: string;
        sender: string;
        subject: string | null;
        snippet: string | null;
        at: string;
      }[],
  );
  return rows.map((r) => ({ kind: "mail", id: `mail:${r.id}`, at: r.at, sender: r.sender, subject: r.subject, snippet: r.snippet }));
}
