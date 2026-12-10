import type { Hono } from "hono";
import type pg from "pg";
import type { TimelineEntryView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { listRowChanges } from "../audit";
import { listMeetings, listReleasedMail } from "../capture";
import { withWorkspace } from "../workspaces";

export type TimelineRecordKind = "contacts" | "companies" | "deals";
export type TimelineCursor = { at: string; kind: TimelineEntryView["kind"]; id: string };

// each read returns up to `limit` entries strictly older than `before` by (at, kind, id), newest first
export type TimelineSources = {
  loadRecord(workspaceId: string, kind: TimelineRecordKind, id: string): Promise<{ emails: string[]; domain?: string | null } | null>;
  mail(workspaceId: string, addresses: string[], before: TimelineCursor | null, limit: number): Promise<TimelineEntryView[]>;
  meetings(
    workspaceId: string,
    match: { addresses: string[]; domains: string[] },
    before: TimelineCursor | null,
    limit: number,
  ): Promise<TimelineEntryView[]>;
  notes(workspaceId: string, kind: TimelineRecordKind, id: string, before: TimelineCursor | null, limit: number): Promise<TimelineEntryView[]>;
  changes(workspaceId: string, kind: TimelineRecordKind, id: string, before: TimelineCursor | null, limit: number): Promise<TimelineEntryView[]>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AT_FORMAT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}$/;
const KINDS = ["mail", "meeting", "note", "change"] as const;
const MAX_ADDRESSES = 500;

const sourceId = (e: TimelineEntryView): string => e.id.slice(e.kind.length + 1);

function compare(a: TimelineCursor, b: TimelineCursor): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  if (a.kind === "change") return Number(a.id) - Number(b.id);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const keyOf = (e: TimelineEntryView): TimelineCursor => ({ at: e.at, kind: e.kind, id: sourceId(e) });

export function mergeTimeline(lists: TimelineEntryView[][], limit: number): { entries: TimelineEntryView[]; more: boolean } {
  const all = lists.flat().sort((a, b) => compare(keyOf(b), keyOf(a)));
  return { entries: all.slice(0, limit), more: all.length > limit };
}

const encodeCursor = (c: TimelineCursor): string => Buffer.from(`${c.at}|${c.kind}|${c.id}`).toString("base64url");

function decodeCursor(raw: string): TimelineCursor | null {
  const parts = Buffer.from(raw, "base64url").toString("utf8").split("|");
  if (parts.length !== 3) return null;
  const [at, kind, id] = parts as [string, string, string];
  const k = KINDS.find((x) => x === kind);
  if (!k || !AT_FORMAT.test(at)) return null;
  if (k === "change" ? !/^\d{1,18}$/.test(id) : !/^[\w-]{1,64}$/.test(id)) return null;
  return { at, kind: k, id };
}

export type EventSummaryLookup = (
  workspaceId: string,
  eventIds: string[],
) => Promise<Map<string, { transcriptId: string; pointCount: number; points: { text: string; cites: number[] }[] }>>;

const SUMMARY_POINTS = 3;

async function addSummaries(entries: TimelineEntryView[], ws: string, lookup: EventSummaryLookup): Promise<TimelineEntryView[]> {
  const ids = entries.filter((e) => e.kind === "meeting").map(sourceId);
  if (ids.length === 0) return entries;
  const found = await lookup(ws, ids);
  return entries.map((e) => {
    const s = e.kind === "meeting" ? found.get(sourceId(e)) : undefined;
    if (e.kind !== "meeting" || !s) return e;
    return {
      ...e,
      transcriptId: s.transcriptId,
      pointCount: s.pointCount,
      points: s.points.slice(0, SUMMARY_POINTS).map((p) => ({ text: p.text, cites: p.cites })),
    };
  });
}

export function mountTimeline(app: Hono<AppEnv>, sources: TimelineSources, summaries?: EventSummaryLookup): void {
  for (const kind of ["contacts", "companies", "deals"] as const) {
    app.get(`/records/${kind}/:id/timeline`, async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const rawLimit = c.req.query("limit");
      let limit = 50;
      if (rawLimit !== undefined) {
        if (!/^\d+$/.test(rawLimit)) return c.json({ error: "invalid_request" }, 400);
        limit = Number(rawLimit);
        if (limit < 1 || limit > 100) return c.json({ error: "invalid_request" }, 400);
      }
      const rawCursor = c.req.query("cursor");
      let before: TimelineCursor | null = null;
      if (rawCursor !== undefined) {
        before = decodeCursor(rawCursor);
        if (!before) return c.json({ error: "invalid_request" }, 400);
      }
      const ws = c.get("session").workspaceId;
      try {
        const record = await sources.loadRecord(ws, kind, id);
        if (!record) return c.json({ error: "not_found" }, 404);
        const addresses = [...new Set(record.emails.map((e) => e.trim().toLowerCase()).filter((e) => e !== ""))];
        if (addresses.length > MAX_ADDRESSES) return c.json({ error: "unavailable" }, 503);
        const domain = record.domain?.trim().toLowerCase() ?? "";
        const [mail, meetings, notes, changes] = await Promise.all([
          sources.mail(ws, addresses, before, limit + 1),
          sources.meetings(ws, { addresses, domains: domain === "" ? [] : [domain] }, before, limit + 1),
          sources.notes(ws, kind, id, before, limit + 1),
          sources.changes(ws, kind, id, before, limit + 1),
        ]);
        const merged = mergeTimeline([mail, meetings, notes, changes], limit);
        const more = merged.more;
        const entries = summaries ? await addSummaries(merged.entries, ws, summaries) : merged.entries;
        const last = entries[entries.length - 1];
        return c.json({ entries, next: more && last ? encodeCursor(keyOf(last)) : null });
      } catch {
        return c.json({ error: "unavailable" }, 503);
      }
    });
  }
}

const NOTE_COLUMN = { contacts: "contact_id", companies: "company_id", deals: "deal_id" } as const;
const NOTE_AT = `(created_at at time zone 'UTC')`;

export function pgTimelineSources(pool: pg.Pool): TimelineSources {
  return {
    async loadRecord(ws, kind, id) {
      return withWorkspace(pool, ws, async (c) => {
        const sql =
          kind === "contacts"
            ? "select email from contacts where id = $1"
            : kind === "companies"
              ? `select ct.email, co.domain from companies co left join contacts ct on ct.company_id = co.id
                 where co.id = $1 order by ct.email limit ${MAX_ADDRESSES * 4 + 1}`
              : "select ct.email from deals d left join contacts ct on ct.id = d.contact_id where d.id = $1";
        const rows = (await c.query(sql, [id])).rows as { email: string | null; domain?: string | null }[];
        if (rows.length === 0) return null;
        return {
          emails: rows.map((r) => r.email).filter((e): e is string => e !== null),
          domain: rows[0]?.domain ?? null,
        };
      });
    },
    mail: (ws, addresses, before, limit) => listReleasedMail(pool, ws, addresses, before, limit),
    meetings: (ws, match, before, limit) => listMeetings(pool, ws, match, before, limit),
    async notes(ws, kind, id, before, limit) {
      const params: unknown[] = [ws, id];
      let keyset = "";
      if (before) {
        params.push(before.at);
        const at = `$${params.length}::timestamp`;
        if (before.kind === "note") {
          params.push(before.id);
          keyset = `and (${NOTE_AT} < ${at} or (${NOTE_AT} = ${at} and id::text collate "C" < $${params.length}::text))`;
        } else {
          keyset = before.kind > "note" ? `and ${NOTE_AT} <= ${at}` : `and ${NOTE_AT} < ${at}`;
        }
      }
      params.push(limit);
      const sql = `select id::text as id, body, to_char(${NOTE_AT}, 'YYYY-MM-DD"T"HH24:MI:SS.US') as at
                   from notes where workspace_id = $1 and ${NOTE_COLUMN[kind]} = $2 ${keyset}
                   order by ${NOTE_AT} desc, id::text collate "C" desc limit $${params.length}`;
      const rows = await withWorkspace(pool, ws, async (c) => (await c.query(sql, params)).rows as { id: string; body: string; at: string }[]);
      return rows.map((r) => ({ kind: "note", id: `note:${r.id}`, at: r.at, body: r.body }));
    },
    changes: (ws, kind, id, before, limit) => listRowChanges(pool, ws, kind, id, before, limit),
  };
}
