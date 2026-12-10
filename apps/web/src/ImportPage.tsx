import { useMemo, useRef, useState } from "react";
import type { WorkspaceRole } from "@mycrm/shared";
import { readCsvHeader, type ApplyResult, type BatchPreview, type ImportApi, type ImportObject, type UndoResult } from "./importApi";

const MAX_BYTES = 10_485_760;
const OBJECTS: { value: ImportObject; label: string }[] = [
  { value: "contacts", label: "Contacts" },
  { value: "companies", label: "Companies" },
  { value: "deals", label: "Deals" },
];
const TARGETS: Record<ImportObject, string[]> = {
  contacts: ["first_name", "last_name", "name", "email", "phone", "title", "company_name"],
  companies: ["name", "domain"],
  deals: ["name", "amount", "stage_name", "company_name", "contact_name"],
};
type TemplateChoice = "pipedrive" | "hubspot" | "custom";
const NO_RETRY = new Set(["unavailable", "network"]);
const UNDO_OVER = new Set(["undo_expired", "already_undone", "not_applicable"]);

const TOO_LARGE = "That file is too large. The limit is 10 MB.";
const NOT_UTF8 = "That file is not UTF-8 text. Save it as CSV (UTF-8) and choose it again.";
const BAD_HEADER = "We could not read the header row of this file, so columns cannot be mapped.";
const BAD_KEY = "Give every column mapped to a custom field a key.";

type Counts = Record<string, number>;

function CountList({ counts, labels }: { counts: Counts; labels: [string, string][] }) {
  return (
    <ul>
      {labels.map(([key, label]) => (
        <li key={key}>
          {label}: {counts[key]}
        </li>
      ))}
    </ul>
  );
}

function Samples({ title, rows }: { title: string; rows: { row: number; fields: Record<string, string> }[] }) {
  if (rows.length === 0) return null;
  return (
    <>
      <h3>{title}</h3>
      <table className="table">
        <tbody>
          {rows.map((r) => (
            <tr key={r.row}>
              <td>{r.row}</td>
              {Object.entries(r.fields).map(([k, v]) => (
                <td key={k}>{`${k}: ${v}`}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Wizard({ role, importApi }: { role: WorkspaceRole; importApi: ImportApi }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [object, setObject] = useState<ImportObject>("contacts");
  const [template, setTemplate] = useState<TemplateChoice>("pipedrive");
  const [targets, setTargets] = useState<Record<number, string>>({});
  const [keys, setKeys] = useState<Record<number, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<BatchPreview | null>(null);
  const [applyResult, setApplyResult] = useState<ApplyResult | null>(null);
  const [undoResult, setUndoResult] = useState<UndoResult | null>(null);
  const [canRetryApply, setCanRetryApply] = useState(true);
  const [undoOffered, setUndoOffered] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<"preview" | "apply" | "undo" | null>(null);
  const running = useRef(false);
  const reading = useRef(0);

  const header = useMemo(() => (file && template === "custom" ? readCsvHeader(file.text) : null), [file, template]);
  const headerProblem = file && template === "custom" && header === null ? BAD_HEADER : null;
  const isAdmin = role === "admin";

  const reset = () => {
    setPreview(null);
    setApplyResult(null);
    setUndoResult(null);
    setProblem(null);
    setCanRetryApply(true);
    setUndoOffered(true);
    setConfirming(false);
  };

  const onFile = async (chosen: File | undefined) => {
    const token = ++reading.current;
    reset();
    setFile(null);
    setTargets({});
    setKeys({});
    if (!chosen) return;
    if (chosen.size > MAX_BYTES) {
      setProblem(TOO_LARGE);
      return;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await chosen.arrayBuffer());
      if (token === reading.current) setFile({ name: chosen.name, text });
    } catch {
      if (token === reading.current) setProblem(NOT_UTF8);
    }
  };

  const guarded = async (kind: "preview" | "apply" | "undo", run: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(kind);
    try {
      await run();
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  const doPreview = () =>
    guarded("preview", async () => {
      if (!file) return;
      reset();
      let overrides: Record<string, string> | undefined;
      if (template === "custom") {
        overrides = {};
        for (const [i] of (header ?? []).entries()) {
          const t = targets[i] ?? "";
          if (t === "") continue;
          const key = (keys[i] ?? "").trim();
          if (t === "custom" && key === "") {
            setProblem(BAD_KEY);
            return;
          }
          overrides[String(i)] = t === "custom" ? `custom.${key}` : t;
        }
      }
      const r = await importApi.dryRun({ object, csv: file.text, ...(overrides ? { overrides } : { template: template as "pipedrive" | "hubspot" }) });
      if (r.kind === "ok") setPreview(r.value);
      else setProblem(r.message);
    });

  const doApply = () =>
    guarded("apply", async () => {
      if (!preview) return;
      setProblem(null);
      const r = await importApi.apply(preview.id);
      if (r.kind === "ok") {
        setApplyResult(r.value);
        setPreview(null);
      } else {
        setProblem(r.message);
        setCanRetryApply(NO_RETRY.has(r.code));
      }
    });

  const doUndo = () =>
    guarded("undo", async () => {
      if (!applyResult) return;
      setConfirming(false);
      setProblem(null);
      const r = await importApi.undo(applyResult.id);
      if (r.kind === "ok") {
        setUndoResult(r.value);
        setUndoOffered(false);
      } else {
        setProblem(r.message);
        if (UNDO_OVER.has(r.code)) setUndoOffered(false);
      }
    });

  const alertText = problem ?? headerProblem;
  const canPreview = file !== null && busy === null && (template !== "custom" || header !== null);
  const showUndo = isAdmin && applyResult !== null && undoOffered && undoResult === null;

  return (
    <section className="page">
      <h1>Import</h1>
      <div className="filters">
        <label>
          CSV file
          <input type="file" accept=".csv,text/csv" onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
        <label>
          Object
          <select
            value={object}
            onChange={(e) => {
              setObject(e.target.value as ImportObject);
              setTargets({});
              setKeys({});
            }}
          >
            {OBJECTS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Template
          <select value={template} onChange={(e) => setTemplate(e.target.value as TemplateChoice)}>
            <option value="pipedrive">Pipedrive</option>
            <option value="hubspot">HubSpot</option>
            <option value="custom">Custom mapping</option>
          </select>
        </label>
      </div>
      {file && <p className="muted">File: {file.name}</p>}
      {template === "custom" && header && (
        <table className="table">
          <tbody>
            {header.map((h, i) => (
              <tr key={i}>
                <td>{h}</td>
                <td>
                  <select
                    aria-label={`Target for ${h}`}
                    value={targets[i] ?? ""}
                    onChange={(e) => setTargets((t) => ({ ...t, [i]: e.target.value }))}
                  >
                    <option value="">Not mapped</option>
                    {TARGETS[object].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                    <option value="custom">Custom field</option>
                  </select>
                  {targets[i] === "custom" && (
                    <input
                      aria-label={`Custom field key for ${h}`}
                      value={keys[i] ?? ""}
                      onChange={(e) => setKeys((k) => ({ ...k, [i]: e.target.value }))}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p>
        <button type="button" className="button" disabled={!canPreview} onClick={() => void doPreview()}>
          Preview import
        </button>
      </p>
      {alertText && (
        <p className="alert" role="alert">
          {alertText}
        </p>
      )}

      {preview && (
        <div className="banner">
          <h2>Preview</h2>
          <CountList
            counts={preview.counts}
            labels={[
              ["rows", "Rows"],
              ["create", "Create"],
              ["update", "Update"],
              ["error", "Errors"],
            ]}
          />
          <Samples title="Will be created" rows={preview.preview.create} />
          <Samples title="Will be updated" rows={preview.preview.update} />
          {preview.preview.error.length > 0 && (
            <ul>
              {preview.preview.error.map((e) => (
                <li key={e.row}>{`Row ${e.row}: ${e.code}`}</li>
              ))}
            </ul>
          )}
          {preview.counts.create + preview.counts.update > 0 && canRetryApply && (
            <button type="button" className="button" disabled={busy === "apply"} onClick={() => void doApply()}>
              Apply import
            </button>
          )}
          {!canRetryApply && (
            <button type="button" className="button secondary" onClick={reset}>
              Start again
            </button>
          )}
        </div>
      )}

      {applyResult && (
        <div className="banner">
          <h2>Result</h2>
          <p>Status: {applyResult.status}</p>
          {applyResult.status === "partial" && <p className="alert">Some rows were not applied.</p>}
          <CountList
            counts={applyResult.counts}
            labels={[
              ["applied", "Applied"],
              ["skipped", "Skipped"],
              ["failed", "Failed"],
            ]}
          />
          {showUndo && (
            <button type="button" className="button secondary" disabled={busy === "undo"} onClick={() => setConfirming(true)}>
              Undo import
            </button>
          )}
        </div>
      )}

      {undoResult && (
        <div className="banner">
          <h2>Import undone</h2>
          <CountList
            counts={undoResult.counts}
            labels={[
              ["deleted", "Deleted"],
              ["restored", "Restored"],
              ["kept", "Kept"],
              ["missing", "Missing"],
            ]}
          />
          {undoResult.kept.length > 0 && (
            <ul>
              {undoResult.kept.map((k) => (
                <li key={`${k.rowNumber}-${k.recordId}`}>{`Row ${k.rowNumber}: ${k.reason}`}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {confirming && (
        <div className="dialog" role="dialog" aria-modal="true" aria-label="Undo import">
          <p>
            Records this import created and nobody touched are deleted. Values it changed are put back. Anything a person edited or
            linked is kept and listed.
          </p>
          <button type="button" className="button" onClick={() => void doUndo()}>
            Confirm undo
          </button>{" "}
          <button type="button" className="button secondary" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}

export function ImportPage({ role, importApi }: { role: WorkspaceRole; importApi: ImportApi }) {
  if (role === "viewer") {
    return (
      <section className="page">
        <h1>Import</h1>
        <p className="muted">Importing is for members and admins</p>
      </section>
    );
  }
  return <Wizard role={role} importApi={importApi} />;
}
