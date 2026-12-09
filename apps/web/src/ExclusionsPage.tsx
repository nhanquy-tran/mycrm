import { useEffect, useState, type FormEvent, type ReactElement } from "react";
import type { ExclusionKind, ExclusionRuleView, WorkspaceRole } from "@mycrm/shared";
import type { ExclusionsApi } from "./api";

const KIND_LABELS: Record<ExclusionKind, string> = { domain: "Domain", address: "Address", label: "Label" };

type Load = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; rules: ExclusionRuleView[] };

export function ExclusionsPage(props: { role: WorkspaceRole; exclusions: ExclusionsApi }): ReactElement {
  const { role, exclusions } = props;
  const canEdit = role === "admin" || role === "member";
  const [state, setState] = useState<Load>({ kind: "loading" });
  const [kind, setKind] = useState<ExclusionKind>("domain");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void exclusions.list().then((r) => {
      if (!live) return;
      setState(r.kind === "ok" ? { kind: "ready", rules: r.value } : { kind: "error", message: r.message });
    });
    return () => {
      live = false;
    };
  }, [exclusions]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const r = await exclusions.add({ kind, value });
    if (r.kind === "error") {
      setError(r.message);
      return;
    }
    setValue("");
    setState((s) => (s.kind === "ready" ? { kind: "ready", rules: [r.value, ...s.rules] } : s));
  };

  const remove = async (id: string) => {
    setError(null);
    const r = await exclusions.remove(id);
    if (r.kind === "error") {
      setError(r.message);
      return;
    }
    setState((s) => (s.kind === "ready" ? { kind: "ready", rules: s.rules.filter((x) => x.id !== id) } : s));
  };

  return (
    <section className="page">
      <h1>Exclusions</h1>
      <p className="muted">Mail matching these rules is never captured.</p>
      {!canEdit && <p className="muted">Only members can manage exclusion rules.</p>}
      {canEdit && (
        <form onSubmit={(e) => void add(e)}>
          <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as ExclusionKind)}>
            {Object.entries(KIND_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <input aria-label="Value" type="text" value={value} onChange={(e) => setValue(e.target.value)} maxLength={254} required />
          <button type="submit" className="button">
            Add
          </button>
        </form>
      )}
      {error !== null && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {state.kind === "loading" && (
        <p className="muted" role="status">
          Loading…
        </p>
      )}
      {state.kind === "error" && (
        <p className="alert" role="alert">
          {state.message}
        </p>
      )}
      {state.kind === "ready" && state.rules.length === 0 && <p className="muted">No exclusion rules yet.</p>}
      {state.kind === "ready" && state.rules.length > 0 && (
        <ul>
          {state.rules.map((r) => (
            <li key={r.id}>
              <span className="muted">{KIND_LABELS[r.kind]}</span> <span>{r.value}</span>
              {canEdit && (
                <button type="button" className="button secondary" onClick={() => void remove(r.id)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
