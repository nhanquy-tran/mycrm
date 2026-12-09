import { useEffect, useState } from "react";
import type { CustomFieldObject, CustomValue } from "@mycrm/shared";
import type { CustomisationApi } from "./customisationApi";

type State = { kind: "loading" } | { kind: "ok"; fields: CustomValue[] } | { kind: "error"; message: string } | { kind: "hidden" };

export function CustomFieldsPanel({
  object,
  recordId,
  canWrite,
  canAdmin,
  api,
}: {
  object: CustomFieldObject;
  recordId: string;
  canWrite: boolean;
  canAdmin: boolean;
  api: CustomisationApi;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setState({ kind: "loading" });
    setEditing(null);
    setError(null);
    void api.getValues(object, recordId).then((r) => {
      if (!live) return;
      if (r.kind === "ok") setState({ kind: "ok", fields: r.value });
      else if (r.kind === "not_found") setState({ kind: "hidden" });
      else setState({ kind: "error", message: r.message });
    });
    return () => {
      live = false;
    };
  }, [api, object, recordId, attempt]);

  if (state.kind === "hidden") return null;
  if (state.kind === "loading") {
    return (
      <p className="muted" role="status">
        Loading…
      </p>
    );
  }
  if (state.kind === "error") {
    return (
      <section aria-label="Custom fields">
        <p className="alert" role="alert">
          {state.message}
        </p>
        <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
          Retry
        </button>
      </section>
    );
  }
  if (state.fields.length === 0) {
    return canAdmin ? (
      <p>
        <a href="/settings/fields">Add fields</a>
      </p>
    ) : null;
  }

  const startEdit = (f: CustomValue) => {
    setEditing(f.key);
    setDraft(f.value ?? "");
    setError(null);
  };

  const send = async (f: CustomValue, value: string | null) => {
    setError(null);
    setBusy(true);
    const r = await api.setValue(object, recordId, f.key, value);
    setBusy(false);
    if (r.kind === "ok") {
      const stored = r.value.value;
      setState((prev) =>
        prev.kind === "ok" ? { kind: "ok", fields: prev.fields.map((x) => (x.key === f.key ? { ...x, value: stored } : x)) } : prev,
      );
      setEditing(null);
    } else setError(r.kind === "error" ? r.message : "This field no longer exists.");
  };

  const save = (f: CustomValue) => {
    const value = draft.trim();
    if (value === "") {
      setError("Enter a value or use Clear.");
      return;
    }
    void send(f, value);
  };

  return (
    <section aria-label="Custom fields">
      <h2>Custom fields</h2>
      <dl>
        {state.fields.map((f) => (
          <div key={f.id}>
            <dt>{f.label}</dt>
            <dd>
              <span>{f.value ?? "—"}</span>
              {editing === f.key ? (
                <>
                  <br />
                  <label>
                    {f.label}
                    {f.type === "choice" ? (
                      <select value={draft} onChange={(e) => setDraft(e.target.value)}>
                        <option value="">Choose…</option>
                        {(f.choices ?? []).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                      />
                    )}
                  </label>{" "}
                  <button type="button" className="button" disabled={busy} onClick={() => save(f)}>
                    Save
                  </button>{" "}
                  <button type="button" className="button secondary" disabled={busy} onClick={() => void send(f, null)}>
                    Clear
                  </button>{" "}
                  <button type="button" className="button secondary" disabled={busy} onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                  {error !== null && (
                    <p className="alert" role="alert">
                      {error}
                    </p>
                  )}
                </>
              ) : (
                canWrite && (
                  <>
                    {" "}
                    <button type="button" className="button secondary" aria-label={`Edit ${f.label}`} onClick={() => startEdit(f)}>
                      Edit
                    </button>
                  </>
                )
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
