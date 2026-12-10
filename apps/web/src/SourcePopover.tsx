import { useEffect, useState } from "react";
import type { FieldEvidenceView } from "@mycrm/shared";
import type { EvidenceApi } from "./api";

const NONE = "No AI source recorded for this value.";

type State = { kind: "loading" } | { kind: "ok"; value: FieldEvidenceView | null } | { kind: "error" };

export function SourcePopover({
  api,
  recordTable,
  recordId,
  field,
  displayed,
}: {
  api: EvidenceApi;
  recordTable: "contacts" | "companies";
  recordId: string;
  field: string;
  displayed: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const shown = (displayed ?? "").trim();

  useEffect(() => {
    if (!open || shown === "") return;
    let live = true;
    setState({ kind: "loading" });
    void api.value(recordTable, recordId, field).then((r) => {
      if (live) setState(r.kind === "ok" ? { kind: "ok", value: r.value } : { kind: "error" });
    });
    return () => {
      live = false;
    };
  }, [open, attempt, api, recordTable, recordId, field, shown]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const body = () => {
    if (shown === "") return <p className="muted">{NONE}</p>;
    if (state.kind === "loading") return <p className="muted">Loading…</p>;
    if (state.kind === "error") {
      return (
        <div className="alert" role="alert">
          <p>We could not load the source.</p>
          <button type="button" className="button secondary" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        </div>
      );
    }
    const v = state.value;
    const ledger = (v?.value ?? "").trim();
    if (!v || ledger === "" || ledger !== shown) return <p className="muted">{NONE}</p>;
    return (
      <div>
        {v.quote === null ? <p className="muted">Source removed</p> : <blockquote>{v.quote}</blockquote>}
        <p className="muted">
          Model: <span>{v.model}</span>
        </p>
        <p className="muted">
          Confidence: <span>{Math.round(v.confidence * 100)}%</span>
        </p>
        <p className="muted">
          Recorded: <span>{new Date(v.createdAt).toLocaleString()}</span>
        </p>
      </div>
    );
  };

  return (
    <>
      {" "}
      <button type="button" className="button secondary" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Why?
      </button>
      {open && <div className="popover">{body()}</div>}
    </>
  );
}
