import type pg from "pg";

export type PurgeCounts = { calendarEvents: number; heldMail: number; syncCursors: number };

export type QuoteRemover = (client: pg.PoolClient, keys: readonly string[]) => Promise<number>;
export type QuoteRemovers = { evidence: QuoteRemover; decisions: QuoteRemover };

// pipelines store capture_items.source_id, the agent surface stores capture_items.id; both keys are removed
export async function removeQuotes(
  client: pg.PoolClient,
  removers: QuoteRemovers,
  items: readonly { id: string; source_id: string }[],
): Promise<void> {
  const keys = [...new Set(items.flatMap((i) => [i.id, i.source_id]))];
  if (keys.length === 0) return;
  await removers.evidence(client, keys);
  await removers.decisions(client, keys);
}

export async function purgeMailboxData(
  client: pg.PoolClient,
  workspaceId: string,
  accountEmail: string,
  removers: QuoteRemovers,
): Promise<PurgeCounts> {
  const items = await client.query<{ id: string; source_id: string }>(
    "select id::text as id, source_id from capture_items where workspace_id = $1 and starts_with(source_id, $2::text || ':')",
    [workspaceId, accountEmail],
  );
  await removeQuotes(client, removers, items.rows);
  const events = await client.query("delete from capture_calendar_events where workspace_id = $1 and account_email = $2", [
    workspaceId,
    accountEmail,
  ]);
  const mail = await client.query(
    "delete from capture_items where workspace_id = $1 and status = 'held' and starts_with(source_id, $2::text || ':')",
    [workspaceId, accountEmail],
  );
  await client.query(
    `update capture_items set resolve_state = 'expired'
     where workspace_id = $1 and status = 'released' and resolve_state = 'extraction_skipped' and starts_with(source_id, $2::text || ':')`,
    [workspaceId, accountEmail],
  );
  const cursors = await client.query("delete from capture_sync_state where workspace_id = $1 and account_email = $2", [
    workspaceId,
    accountEmail,
  ]);
  return { calendarEvents: events.rowCount ?? 0, heldMail: mail.rowCount ?? 0, syncCursors: cursors.rowCount ?? 0 };
}

export async function mailboxDataImpact(client: pg.PoolClient, workspaceId: string, accountEmail: string): Promise<PurgeCounts> {
  const r = await client.query<{ events: number; mail: number; cursors: number }>(
    `select
       (select count(*)::int from capture_calendar_events where workspace_id = $1 and account_email = $2) as events,
       (select count(*)::int from capture_items where workspace_id = $1 and status = 'held' and starts_with(source_id, $2::text || ':')) as mail,
       (select count(*)::int from capture_sync_state where workspace_id = $1 and account_email = $2) as cursors`,
    [workspaceId, accountEmail],
  );
  const row = r.rows[0];
  return { calendarEvents: row?.events ?? 0, heldMail: row?.mail ?? 0, syncCursors: row?.cursors ?? 0 };
}
