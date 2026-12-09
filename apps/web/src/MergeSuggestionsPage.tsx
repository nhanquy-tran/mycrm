import { useCallback, useEffect, useState } from "react";
import type { ContactView, WorkspaceRole } from "@mycrm/shared";
import type { MergeSuggestionsApi, MergeSuggestionView } from "./api";

const REASONS: Record<string, string> = {
  same_email: "Same email",
  same_name_same_company: "Same name and company",
  same_name_same_domain: "Same name and email domain",
  same_phone: "Same phone number",
};
const CONFLICT = "This contact just received new mail. Try again.";
const GONE = "Someone already decided this suggestion.";

const nameOf = (c: ContactView) => [c.firstName, c.lastName].filter((p) => p).join(" ").trim() || "Unnamed contact";

function ContactLine({ contact, label }: { contact: ContactView; label: string }) {
  return (
    <div>
      <strong>{nameOf(contact)}</strong>
      {contact.email ? <span className="muted"> {contact.email}</span> : null}
      <div className="muted">{label}</div>
    </div>
  );
}

export function MergeSuggestionsPage({ role, suggestions }: { role: WorkspaceRole; suggestions: MergeSuggestionsApi }) {
  const [rows, setRows] = useState<MergeSuggestionView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const canWrite = role === "admin" || role === "member";

  const loadFirst = useCallback(async () => {
    const r = await suggestions.list();
    if (r.kind === "ok") {
      setRows(r.value.suggestions);
      setNext(r.value.next);
      setLoadError(null);
      setState("ready");
    } else {
      setLoadError(r.kind === "error" ? r.message : "Something went wrong. Please try again.");
      setState((s) => (s === "ready" ? s : "error"));
    }
  }, [suggestions]);

  useEffect(() => {
    void loadFirst();
  }, [loadFirst]);

  const retry = () => {
    setState("loading");
    void loadFirst();
  };

  const loadMore = async () => {
    if (next === null) return;
    const r = await suggestions.list(next);
    if (r.kind === "ok") {
      setRows((prev) => [...prev, ...r.value.suggestions]);
      setNext(r.value.next);
      setLoadError(null);
    } else {
      setLoadError(r.kind === "error" ? r.message : "Something went wrong. Please try again.");
    }
  };

  const scan = async () => {
    setScanning(true);
    setStatus(null);
    const r = await suggestions.scan();
    setScanning(false);
    if (r.kind !== "ok") {
      setStatus(r.kind === "error" ? r.message : "Something went wrong. Please try again.");
      return;
    }
    setStatus(r.value.created === 0 ? "No new suggestions found." : `Found ${r.value.created} new suggestions.`);
    await loadFirst();
  };

  const decide = async (s: MergeSuggestionView, action: "accept" | "reject") => {
    setBusy((b) => new Set(b).add(s.id));
    setRowErrors((e) => Object.fromEntries(Object.entries(e).filter(([id]) => id !== s.id)));
    setStatus(null);
    const r = action === "accept" ? await suggestions.accept(s.id) : await suggestions.reject(s.id);
    setBusy((b) => {
      const n = new Set(b);
      n.delete(s.id);
      return n;
    });
    if (r.kind === "ok") {
      setRows((prev) => prev.filter((x) => x.id !== s.id));
      setStatus(action === "accept" ? `Merged into ${nameOf(s.keep)}.` : "Suggestion rejected.");
    } else if (r.kind === "gone") {
      setRows((prev) => prev.filter((x) => x.id !== s.id));
      setStatus(GONE);
    } else {
      const message = r.kind === "conflict" ? CONFLICT : r.message;
      setRowErrors((e) => ({ ...e, [s.id]: message }));
    }
  };

  if (state === "loading") {
    return (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }
  if (state === "error") {
    return (
      <div className="page">
        <p className="alert" role="alert">
          {loadError}
        </p>
        <button type="button" className="button" onClick={retry}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <section className="page">
      <h1>Merge suggestions</h1>
      {canWrite && (
        <button type="button" className="button" disabled={scanning} onClick={() => void scan()}>
          Scan for duplicates
        </button>
      )}
      {status !== null && <p role="status">{status}</p>}
      {loadError !== null && (
        <p className="alert" role="alert">
          {loadError}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="muted">No merge suggestions.</p>
      ) : (
        <ul>
          {rows.map((s) => {
            const working = busy.has(s.id);
            return (
              <li key={s.id}>
                <ContactLine contact={s.keep} label="Kept" />
                <ContactLine contact={s.drop} label="Merged into the kept contact and removed" />
                <div>
                  <span>{REASONS[s.reason] ?? s.reason}</span> <span className="muted">Match score: {s.score}</span>
                </div>
                {canWrite && (
                  <div>
                    <button type="button" className="button" disabled={working} onClick={() => void decide(s, "accept")}>
                      Merge into {nameOf(s.keep)}
                    </button>{" "}
                    <button type="button" className="button secondary" disabled={working} onClick={() => void decide(s, "reject")}>
                      Not the same person
                    </button>
                  </div>
                )}
                {rowErrors[s.id] !== undefined && (
                  <p className="alert" role="alert">
                    {rowErrors[s.id]}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {next !== null && (
        <button type="button" className="button secondary" onClick={() => void loadMore()}>
          Load more
        </button>
      )}
    </section>
  );
}
