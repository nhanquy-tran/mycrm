export type PlaybookSection = "audience" | "approach" | "stages";
export type PlaybookEntry = { section: PlaybookSection; version: number; body: string; updatedAt: string };
export type PlaybookEntries = Record<PlaybookSection, PlaybookEntry | null>;
export type PlaybookResult<T> = { kind: "ok"; value: T } | { kind: "error"; status: number; error: string };

export type PlaybookApi = {
  load: () => Promise<PlaybookResult<PlaybookEntries>>;
  save: (section: PlaybookSection, body: string, expectedVersion: number) => Promise<PlaybookResult<{ version: number }>>;
};

export function createPlaybookApi(fetchFn: typeof fetch = (...args) => fetch(...args)): PlaybookApi {
  async function call<T>(path: string, init: RequestInit, pick: (body: Record<string, unknown>) => T): Promise<PlaybookResult<T>> {
    try {
      const res = await fetchFn(`/api/playbook${path}`, { credentials: "same-origin", ...init });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.status !== 200) return { kind: "error", status: res.status, error: String(body.error ?? "unavailable") };
      return { kind: "ok", value: pick(body) };
    } catch {
      return { kind: "error", status: 0, error: "network" };
    }
  }
  return {
    load: () => call("", { method: "GET" }, (b) => b.entries as PlaybookEntries),
    save: (section, body, expectedVersion) =>
      call(
        `/${section}`,
        { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ body, expectedVersion }) },
        (b) => ({ version: Number(b.version) }),
      ),
  };
}
