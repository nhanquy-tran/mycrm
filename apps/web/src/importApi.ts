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

const MESSAGES: Record<string, string> = {
  invalid_request: "The request was not valid. Check the file and the choices and try again.",
  invalid_mapping: "The column mapping is not valid for this object. Check the template or the mapping.",
  empty: "The file has no rows to import.",
  malformed_csv: "The file is not a readable CSV.",
  too_many_rows: "The file has too many rows. Split it and import in parts.",
  invalid_encoding: "The file must be UTF-8 text.",
  too_large: "The file is too large to import.",
  unauthenticated: "Your session has ended. Sign in again.",
  forbidden: "Only members and admins can do this.",
  not_admitted: "This action was not admitted. Nothing was changed.",
  not_found: "That import was not found. Start again.",
  expired: "This preview has expired. Start again.",
  not_applicable: "This import can no longer be applied. Start again.",
  already_undone: "This import was already undone.",
  undo_expired: "The undo window for this import has closed.",
  unavailable: "Importing is unavailable right now. Try again.",
  network: "We could not reach mycrm. Try again.",
  malformed: "The answer from mycrm was not understood. Try again.",
  unknown: "Something went wrong. Try again.",
};

const STATUS_CODES: Record<number, string> = {
  400: "invalid_request",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "not_applicable",
  413: "too_large",
  503: "unavailable",
};

const failure = (code: string): { kind: "error"; code: string; message: string } => ({
  kind: "error",
  code,
  message: MESSAGES[code] ?? MESSAGES.unknown ?? "",
});

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isFields = (v: unknown): v is Record<string, string> => isObj(v) && Object.values(v).every(isStr);
const isList = (v: unknown, check: (x: unknown) => boolean): boolean => Array.isArray(v) && v.every(check);
const numsIn = (v: unknown, keys: string[]): boolean => isObj(v) && keys.every((k) => isNum(v[k]));

function isPreview(v: unknown): v is BatchPreview {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.object) || !isStr(v.status) || !isStr(v.expires_at)) return false;
  if (!numsIn(v.counts, ["rows", "create", "update", "error"]) || !isObj(v.preview)) return false;
  const p = v.preview;
  return (
    isList(p.create, (r) => isObj(r) && isNum(r.row) && isFields(r.fields)) &&
    isList(p.update, (r) => isObj(r) && isNum(r.row) && isStr(r.record_id) && isFields(r.fields)) &&
    isList(p.error, (r) => isObj(r) && isNum(r.row) && isStr(r.code))
  );
}

function isApplied(v: unknown): v is ApplyResult {
  return isObj(v) && isStr(v.id) && (v.status === "committed" || v.status === "partial") && numsIn(v.counts, ["applied", "skipped", "failed"]);
}

function isUndone(v: unknown): v is UndoResult {
  return (
    isObj(v) &&
    isStr(v.id) &&
    v.status === "undone" &&
    numsIn(v.counts, ["deleted", "restored", "kept", "missing"]) &&
    isList(v.undone, (r) => isObj(r) && isNum(r.rowNumber) && isStr(r.recordId) && isStr(r.outcome)) &&
    isList(v.kept, (r) => isObj(r) && isNum(r.rowNumber) && isStr(r.recordId) && isStr(r.reason))
  );
}

async function send<T>(
  fetchFn: typeof fetch,
  path: string,
  body: unknown,
  okStatus: number,
  guard: (v: unknown) => v is T,
): Promise<ImportResult<T>> {
  let res: Response;
  try {
    res = await fetchFn(path, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    return failure("network");
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    json = undefined;
  }
  if (res.status === okStatus) return guard(json) ? { kind: "ok", value: json } : failure("malformed");
  const raw = isObj(json) ? json.error : undefined;
  const code = isStr(raw) && raw in MESSAGES ? raw : (STATUS_CODES[res.status] ?? "unknown");
  return failure(code);
}

export function createImportApi(fetchFn: typeof fetch = (...args) => fetch(...args)): ImportApi {
  const batch = (id: string, action: string) => `/api/import/batches/${encodeURIComponent(id)}/${action}`;
  return {
    dryRun: (input) => send(fetchFn, "/api/import/dry-run", input, 201, isPreview),
    apply: (id) => send(fetchFn, batch(id, "apply"), {}, 200, isApplied),
    undo: (id) => send(fetchFn, batch(id, "undo"), {}, 200, isUndone),
  };
}

export function readCsvHeader(csv: string): string[] | null {
  const text = csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv;
  let commas = 0;
  let semis = 0;
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && ch === ",") commas++;
    else if (!quoted && ch === ";") semis++;
  }
  const delimiter = semis > commas ? ";" : ",";
  const cells: string[] = [];
  let cell = "";
  quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text.charAt(i + 1) === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") break;
    else cell += ch;
  }
  if (quoted) return null;
  cells.push(cell);
  return cells.every((c) => c.trim() === "") ? null : cells.map((c) => c.trim());
}
