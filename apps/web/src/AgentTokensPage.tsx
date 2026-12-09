import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AgentScope, AgentTokenView } from "@mycrm/shared";
import type { AgentTokensApi, AgentTokensResult, CreatedAgentToken } from "./api";

const SCOPES: { scope: AgentScope; hint: string }[] = [
  { scope: "read", hint: "look at records" },
  { scope: "draft", hint: "write notes and drafts" },
  { scope: "write", hint: "create and change records" },
  { scope: "send", hint: "send mail (still needs your approval by default)" },
];

type ListState = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; items: AgentTokenView[] };

export function AgentTokensPage({ tokens }: { tokens: AgentTokensApi }) {
  const [list, setList] = useState<ListState>({ kind: "loading" });
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<AgentScope[]>([]);
  const [days, setDays] = useState(90);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedAgentToken | null>(null);

  const load = useCallback(async () => {
    const r = await tokens.list();
    if (r.kind === "ok") setList({ kind: "ready", items: r.value });
    else setList({ kind: "error", message: r.kind === "error" ? r.message : "Please sign in again." });
  }, [tokens]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (scope: AgentScope) =>
    setChosen((now) => (now.includes(scope) ? now.filter((s) => s !== scope) : [...now, scope]));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    setBusy(true);
    const r: AgentTokensResult<CreatedAgentToken> = await tokens.create({ name: name.trim(), scopes: chosen, expiresInDays: days });
    setBusy(false);
    if (r.kind !== "ok") {
      setFormError(r.kind === "error" ? r.message : "Please sign in again.");
      return;
    }
    const view: AgentTokenView = {
      id: r.value.id,
      name: r.value.name,
      scopes: r.value.scopes,
      prefix: r.value.prefix,
      createdAt: r.value.createdAt,
      expiresAt: r.value.expiresAt,
      revokedAt: r.value.revokedAt,
    };
    setCreated(r.value);
    setList((now) => (now.kind === "ready" ? { kind: "ready", items: [view, ...now.items] } : { kind: "ready", items: [view] }));
    setName("");
    setChosen([]);
  };

  const revoke = async (id: string) => {
    setRowError(null);
    const r = await tokens.revoke(id);
    if (r.kind !== "ok") {
      setRowError(r.kind === "error" ? r.message : "Please sign in again.");
      return;
    }
    const at = new Date().toISOString();
    setList((now) =>
      now.kind === "ready" ? { kind: "ready", items: now.items.map((t) => (t.id === id ? { ...t, revokedAt: at } : t)) } : now,
    );
  };

  return (
    <section className="page">
      <h1>Agent tokens</h1>
      <p className="muted">A token lets an agent act as you, limited to the scopes you choose. It is shown once.</p>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          Name
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required />
        </label>
        <fieldset>
          <legend>Scopes</legend>
          {SCOPES.map(({ scope, hint }) => (
            <label key={scope}>
              <input type="checkbox" checked={chosen.includes(scope)} onChange={() => toggle(scope)} />
              {scope} <span className="muted">{hint}</span>
            </label>
          ))}
        </fieldset>
        <label>
          Expires in (days)
          <input type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} />
        </label>
        {formError && (
          <p className="alert" role="alert">
            {formError}
          </p>
        )}
        <button type="submit" className="button" disabled={busy || chosen.length === 0 || name.trim() === ""}>
          Create token
        </button>
      </form>
      {created && (
        <div className="banner" role="status">
          <p>Copy this token now. You will not see it again.</p>
          <code>{created.secret}</code>{" "}
          <button type="button" className="button secondary" onClick={() => void navigator.clipboard?.writeText(created.secret)}>
            Copy
          </button>
          <button type="button" className="button secondary" onClick={() => setCreated(null)}>
            Done
          </button>
        </div>
      )}
      {rowError && (
        <p className="alert" role="alert">
          {rowError}
        </p>
      )}
      {list.kind === "loading" && <p className="muted">Loading…</p>}
      {list.kind === "error" && (
        <p className="alert" role="alert">
          {list.message}
        </p>
      )}
      {list.kind === "ready" && list.items.length === 0 && <p className="muted">No tokens yet.</p>}
      {list.kind === "ready" && list.items.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Scopes</th>
              <th>Token</th>
              <th>Expires</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.items.map((t) => (
              <tr key={t.id}>
                <td>{t.name}</td>
                <td>{t.scopes.join(", ")}</td>
                <td>{t.prefix}…</td>
                <td>{new Date(t.expiresAt).toLocaleDateString()}</td>
                <td>
                  {t.revokedAt ? (
                    <span className="muted">Revoked</span>
                  ) : (
                    <button type="button" className="button secondary" onClick={() => void revoke(t.id)}>
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
