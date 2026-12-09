import type pg from "pg";
import { listSyncTargets, readRefreshToken } from "../connections";
import { captureSyncStore, type CalendarEventInput, type CaptureSyncStore } from "./sync-store";

export type SyncTarget = { workspaceId: string; accountEmail: string };
export type GoogleClient = { clientId: string; clientSecret: string };

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const TIMEOUT_MS = 20_000;
const CATCH_UP_MARGIN_MS = 60 * 60 * 1000;

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`provider responded ${status}`);
  }
}

type Json = Record<string, unknown>;

async function getJson(doFetch: typeof fetch, url: URL, accessToken: string): Promise<Json> {
  const res = await doFetch(url.toString(), {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError(res.status);
  const body: unknown = await res.json();
  if (typeof body !== "object" || body === null) throw new Error("malformed provider response");
  return body as Json;
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => typeof x === "object" && x !== null) : []);

export async function refreshAccessToken(
  deps: { fetch: typeof fetch } & GoogleClient,
  refreshToken: string,
): Promise<string> {
  const res = await deps.fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: deps.clientId,
      client_secret: deps.clientSecret,
    }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError(res.status);
  const body = (await res.json()) as Json;
  const token = str(body.access_token);
  if (!token) throw new Error("token exchange returned no access token");
  return token;
}

async function currentHistoryId(fetchImpl: typeof fetch, accessToken: string): Promise<string> {
  const id = str((await getJson(fetchImpl, new URL(`${GMAIL}/profile`), accessToken)).historyId);
  if (!id) throw new Error("profile has no history id");
  return id;
}

async function collectPages(
  fetchImpl: typeof fetch,
  accessToken: string,
  build: (pageToken: string | null) => URL,
  onPage: (page: Json) => void,
): Promise<Json> {
  let token: string | null = null;
  for (;;) {
    const page = await getJson(fetchImpl, build(token), accessToken);
    onPage(page);
    token = str(page.nextPageToken);
    if (!token) return page;
  }
}

async function enqueue(
  deps: { store: Pick<CaptureSyncStore, "insertHeldItem">; fetch: typeof fetch },
  target: SyncTarget,
  accessToken: string,
  ids: Iterable<string>,
): Promise<void> {
  for (const id of ids) {
    const url = new URL(`${GMAIL}/messages/${encodeURIComponent(id)}`);
    url.searchParams.set("format", "metadata");
    url.searchParams.append("metadataHeaders", "From");
    url.searchParams.append("metadataHeaders", "Subject");
    let msg: Json;
    try {
      msg = await getJson(deps.fetch, url, accessToken);
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) continue; // deleted before it was read
      throw e;
    }
    const headers = list((msg.payload as Json | undefined)?.headers);
    const header = (name: string) => str(headers.find((h) => String(h.name).toLowerCase() === name)?.value);
    const from = header("from");
    const sender = from ? (/<([^>]+)>/.exec(from)?.[1] ?? from).trim() : null;
    if (!sender) continue;
    await deps.store.insertHeldItem(target.workspaceId, target.accountEmail, {
      sourceId: `${target.accountEmail}:${id}`,
      sender,
      subject: header("subject"),
      snippet: str(msg.snippet),
    });
  }
}

export async function syncGmail(
  deps: { store: CaptureSyncStore; fetch: typeof fetch },
  target: SyncTarget,
  accessToken: string,
): Promise<void> {
  const { workspaceId, accountEmail } = target;
  const saved = await deps.store.getCursor(workspaceId, accountEmail, "gmail");
  if (!saved) {
    await deps.store.setCursor(workspaceId, accountEmail, "gmail", await currentHistoryId(deps.fetch, accessToken));
    return;
  }

  const ids = new Set<string>();
  let newCursor: string;
  try {
    const last = await collectPages(
      deps.fetch,
      accessToken,
      (pageToken) => {
        const url = new URL(`${GMAIL}/history`);
        url.searchParams.set("startHistoryId", saved.cursor);
        url.searchParams.set("historyTypes", "messageAdded");
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        return url;
      },
      (page) => {
        for (const h of list(page.history))
          for (const added of list(h.messagesAdded)) {
            const id = str((added.message as Json | undefined)?.id);
            if (id) ids.add(id);
          }
      },
    );
    newCursor = str(last.historyId) ?? saved.cursor;
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 404) throw e;
    // expired history id: read the profile first so mail arriving during the listing is caught next run
    newCursor = await currentHistoryId(deps.fetch, accessToken);
    ids.clear();
    const after = Math.floor((saved.updatedAt.getTime() - CATCH_UP_MARGIN_MS) / 1000);
    await collectPages(
      deps.fetch,
      accessToken,
      (pageToken) => {
        const url = new URL(`${GMAIL}/messages`);
        url.searchParams.set("q", `after:${after}`);
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        return url;
      },
      (page) => {
        for (const m of list(page.messages)) {
          const id = str(m.id);
          if (id) ids.add(id);
        }
      },
    );
  }

  await enqueue(deps, target, accessToken, ids);
  await deps.store.setCursor(workspaceId, accountEmail, "gmail", newCursor);
}

function toEvent(item: Json): CalendarEventInput | null {
  const sourceId = str(item.id);
  if (!sourceId) return null;
  if (item.status === "cancelled") {
    return { sourceId, status: "cancelled", summary: null, allDay: false, startsAt: null, endsAt: null, attendees: [] };
  }
  const point = (v: unknown): { at: Date; allDay: boolean } | null => {
    const o = (v ?? {}) as Json;
    const dateTime = str(o.dateTime);
    const date = str(o.date);
    const at = dateTime ? new Date(dateTime) : date ? new Date(`${date}T00:00:00Z`) : null;
    return at && !Number.isNaN(at.getTime()) ? { at, allDay: !dateTime } : null;
  };
  const start = point(item.start);
  const end = point(item.end);
  if (!start || !end) return null;
  return {
    sourceId,
    status: "confirmed",
    summary: typeof item.summary === "string" ? item.summary : null,
    allDay: start.allDay,
    startsAt: start.at,
    endsAt: end.at,
    attendees: attendeeAddresses(item),
  };
}

const MAX_ATTENDEES = 200;

function attendeeAddresses(item: Json): string[] {
  const found = new Set<string>();
  const add = (v: unknown) => {
    const email = typeof v === "string" ? v.trim().toLowerCase() : "";
    if (email !== "") found.add(email);
  };
  for (const a of list(item.attendees)) add(a.email);
  const organizer = item.organizer;
  if (typeof organizer === "object" && organizer !== null) add((organizer as Json).email);
  return [...found].slice(0, MAX_ATTENDEES);
}

export async function syncCalendar(
  deps: { store: CaptureSyncStore; fetch: typeof fetch; now?: () => Date },
  target: SyncTarget,
  accessToken: string,
): Promise<void> {
  const { workspaceId, accountEmail } = target;
  const runStart = (deps.now ?? (() => new Date()))();

  // events are stored page by page; the token advances only after the last page
  const listAll = async (syncToken: string | null): Promise<string> => {
    let token: string | null = null;
    for (;;) {
      const url = new URL(CALENDAR);
      url.searchParams.set("maxResults", "250");
      if (syncToken) url.searchParams.set("syncToken", syncToken);
      else {
        url.searchParams.set("timeMin", runStart.toISOString());
        url.searchParams.set("singleEvents", "true");
      }
      if (token) url.searchParams.set("pageToken", token);
      const page = await getJson(deps.fetch, url, accessToken);
      for (const item of list(page.items)) {
        const event = toEvent(item);
        if (event) await deps.store.upsertCalendarEvent(workspaceId, accountEmail, event);
      }
      token = str(page.nextPageToken);
      if (!token) {
        const next = str(page.nextSyncToken);
        if (!next) throw new Error("calendar listing returned no sync token");
        return next;
      }
    }
  };

  const saved = await deps.store.getCursor(workspaceId, accountEmail, "calendar");
  let next: string;
  try {
    next = await listAll(saved?.cursor ?? null);
  } catch (e) {
    if (!saved || !(e instanceof HttpError) || e.status !== 410) throw e;
    next = await listAll(null);
  }
  await deps.store.setCursor(workspaceId, accountEmail, "calendar", next);
}

export async function runSyncTick(deps: {
  pool: pg.Pool;
  encryptionKey: Buffer;
  google: GoogleClient;
  fetch: typeof fetch;
}): Promise<void> {
  let targets: Awaited<ReturnType<typeof listSyncTargets>>;
  try {
    targets = await listSyncTargets(deps.pool);
  } catch (err) {
    console.error("capture sync: listing accounts failed", err);
    return;
  }
  const store = captureSyncStore(deps.pool);

  for (const t of targets) {
    try {
      const refreshToken = await readRefreshToken(
        { pool: deps.pool, encryptionKey: deps.encryptionKey },
        { workspaceId: t.workspaceId, userId: t.userId },
      );
      const accessToken = await refreshAccessToken({ fetch: deps.fetch, ...deps.google }, refreshToken);
      const target = { workspaceId: t.workspaceId, accountEmail: t.accountEmail };
      for (const channel of [
        () => syncGmail({ store, fetch: deps.fetch }, target, accessToken),
        () => syncCalendar({ store, fetch: deps.fetch }, target, accessToken),
      ]) {
        try {
          await channel();
        } catch (err) {
          console.error("capture sync: channel failed", err);
        }
      }
    } catch (err) {
      console.error("capture sync: account skipped", err);
    }
  }
}
