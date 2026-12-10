export type ImportObject = "contacts" | "companies" | "deals";
export type ImportTemplate = "pipedrive" | "hubspot";

export type DryRunInput = {
  object: ImportObject;
  csv: string;
  template?: ImportTemplate;
  overrides?: Record<string, string>;
};

export type BatchPreview = {
  id: string;
  object: ImportObject;
  status: string;
  expires_at: string;
  counts: { rows: number; create: number; update: number; error: number };
  preview: {
    create: { row: number; fields: Record<string, string> }[];
    update: { row: number; record_id: string; fields: Record<string, string> }[];
    error: { row: number; code: string }[];
  };
};

export type ApplyResult = {
  id: string;
  status: "committed" | "partial";
  counts: { applied: number; skipped: number; failed: number };
};

export type UndoResult = {
  id: string;
  status: "undone";
  counts: { deleted: number; restored: number; kept: number; missing: number };
  undone: { rowNumber: number; recordId: string; outcome: string }[];
  kept: { rowNumber: number; recordId: string; reason: string; fields?: string[] }[];
};

export type ImportResult<T> = { kind: "ok"; value: T } | { kind: "error"; code: string; message: string };

export type ImportApi = {
  dryRun: (input: DryRunInput) => Promise<ImportResult<BatchPreview>>;
  apply: (batchId: string) => Promise<ImportResult<ApplyResult>>;
  undo: (batchId: string) => Promise<ImportResult<UndoResult>>;
};

export function createImportApi(fetchFn: typeof fetch = (...args) => fetch(...args)): ImportApi {
  void fetchFn;
  throw new Error("not implemented");
}

export function readCsvHeader(csv: string): string[] | null {
  void csv;
  throw new Error("not implemented");
}
