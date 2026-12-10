import { useCallback, useEffect, useState } from "react";
import type { HistoryEntry } from "@mycrm/shared";
import type { EvidenceApi } from "./api";

export type ValueHistoryPanelProps = {
  api: EvidenceApi;
  table: "contacts" | "companies";
  id: string;
  field: string;
  label: string;
};

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ok"; items: HistoryEntry[]; next: string | null; moreError: boolean; loadingMore: boolean };

const shown = (v: string | null) => (v === null || v === "" ? "(empty)" : v);

export function ValueHistoryPanel({ api, table, id, field, label }: ValueHistoryPanelProps) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState({ kind: "loading" });
    void api.history(table, id, field, undefined).then((r) => {
      if (!live) return;
      setState(
        r.kind === "ok"
          ? { kind: "ok", items: r.value.items, next: r.value.next, moreError: false, loadingMore: false }
          : { kind: "error" },
      );
    });
    return () => {
      live = false;
    };
  }, [api, table, id, field, attempt]);

  const loadMore = useCallback(() => {
    if (state.kind !== "ok" || state.next === null) return;
    const { next } = state;
    setState({ ...state, loadingMore: true, moreError: false });
    void api.history(table, id, field, next).then((r) => {
      setState((s) => {
        if (s.kind !== "ok") return s;
        return r.kind === "ok"
          ? { kind: "ok", items: [...s.items, ...r.value.items], next: r.value.next, moreError: false, loadingMore: false }
          : { ...s, moreError: true, loadingMore: false };
      });
    });
  }, [api, table, id, field, state]);

  const retry = (
    <button type="button" className="button secondary" onClick={() => setAttempt((n) => n + 1)}>
      Retry
    </button>
  );

  if (state.kind === "loading") return <p className="muted">Loading…</p>;
  if (state.kind === "error") {
    return (
      <div className="alert" role="alert">
        <p>We could not load the history of {label}.</p>
        {retry}
      </div>
    );
  }
  if (state.items.length === 0) return <p className="muted">No values for this field yet.</p>;

  return (
    <div>
      <table className="table">
        <tbody>
          {state.items.map((e) => (
            <tr key={`${e.kind}-${e.id}`}>
              <td>{shown(e.value)}</td>
              <td className="muted">
                {e.kind === "ai" ? (
                  <>
                    <span>{Math.round(e.confidence * 100)}%</span> · <span>{e.model}</span> · <span>{e.sourceType}</span>
                  </>
                ) : (
                  <span>Edited by a person</span>
                )}{" "}
                · <time dateTime={e.createdAt}>{new Date(e.createdAt).toLocaleString()}</time>
                {e.kind === "ai" &&
                  (e.quote === null ? <p className="muted">Source removed</p> : <blockquote>{e.quote}</blockquote>)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {state.moreError && (
        <div className="alert" role="alert">
          <p>We could not load more.</p>
        </div>
      )}
      {state.next !== null && (
        <button type="button" className="button secondary" disabled={state.loadingMore} onClick={loadMore}>
          Load more
        </button>
      )}
    </div>
  );
}

export function HistoryButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <>
      {" "}
      <button type="button" className="button secondary" aria-expanded={open} onClick={onToggle}>
        History
      </button>
    </>
  );
}
