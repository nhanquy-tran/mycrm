export type PlaybookSection = "audience" | "approach" | "stages";
export type PlaybookEntry = { section: PlaybookSection; version: number; body: string; updatedAt: string };
export type PlaybookEntries = Record<PlaybookSection, PlaybookEntry | null>;
export type PlaybookResult<T> = { kind: "ok"; value: T } | { kind: "error"; status: number; error: string };

export type PlaybookApi = {
  load: () => Promise<PlaybookResult<PlaybookEntries>>;
  save: (section: PlaybookSection, body: string, expectedVersion: number) => Promise<PlaybookResult<{ version: number }>>;
};
