import { useCallback, useEffect, useRef, useState } from "react";
import type { ActorKind, AuditEventView, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, AuditQuery } from "./api";

const ACTOR_KINDS: { value: ActorKind; label: string }[] = [
  { value: "person", label: "Person" },
  { value: "agent", label: "Agent" },
  { value: "system", label: "System" },
];
const TABLES = ["workspaces", "workspace_members", "invitations"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type Filters = { actorKind: ActorKind | ""; table: string; from: string; to: string };
const NO_FILTERS: Filters = { actorKind: "", table: "", from: "", to: "" };

function readFilters(): Filters {
  const p = new URLSearchParams(window.location.search);
  const kind = p.get("actorKind");
  const table = p.get("table") ?? "";
  const from = p.get("from") ?? "";
  const to = p.get("to") ?? "";
  return {
    actorKind: ACTOR_KINDS.find((k) => k.value === kind)?.value ?? "",
    table: TABLES.includes(table) ? table : "",
    from: DAY.test(from) ? from : "",
    to: DAY.test(to) ? to : "",
  };
}

function toQuery(f: Filters): AuditQuery {
  const q: AuditQuery = {};
  if (f.actorKind) q.actorKind = f.actorKind;
  if (f.table) q.table = f.table;
  if (f.from) {
    const [y, m, d] = f.from.split("-").map(Number);
    q.from = new Date(y ?? 0, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0).toISOString();
  }
  if (f.to) {
    const [y, m, d] = f.to.split("-").map(Number);
    q.to = new Date(y ?? 0, (m ?? 1) - 1, d ?? 1, 23, 59, 59, 999).toISOString();
  }
  return q;
}

function writeUrl(f: Filters) {
  const p = new URLSearchParams();
  if (f.actorKind) p.set("actorKind", f.actorKind);
  if (f.table) p.set("table", f.table);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  const qs = p.toString();
  window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
}

const formatTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

function actorLabel(e: AuditEventView): string {
  if (e.actorKind === "agent") return "Agent";
  if (e.actorKind === "system") return "System";
  return e.actorName ?? "Former member";
}

type View =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "forbidden" }
  | { kind: "ready"; events: AuditEventView[]; nextCursor: string | null };

export function AuditPage({ role, api }: { role: WorkspaceRole; api: ApiClient }) {
  const [filters, setFilters] = useState<Filters>(readFilters);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [moreFailed, setMoreFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0);

  useEffect(() => {
    if (role !== "admin") return;
    const id = ++request.current;
    setView({ kind: "loading" });
    setMoreFailed(false);
    setLoadingMore(false);
    void api.auditEvents(toQuery(filters)).then((r) => {
      if (id !== request.current) return;
      if (r.kind === "ok") setView({ kind: "ready", events: r.events, nextCursor: r.nextCursor });
      else setView({ kind: r.kind });
    });
  }, [api, role, filters, attempt]);

  const change = useCallback((patch: Partial<Filters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  useEffect(() => {
    writeUrl(filters);
  }, [filters]);

  const loadMore = async () => {
    if (view.kind !== "ready" || view.nextCursor === null) return;
    const id = request.current;
    setLoadingMore(true);
    setMoreFailed(false);
    const r = await api.auditEvents({ ...toQuery(filters), before: view.nextCursor });
    if (id !== request.current) return;
    setLoadingMore(false);
    if (r.kind === "ok") setView({ kind: "ready", events: [...view.events, ...r.events], nextCursor: r.nextCursor });
    else setMoreFailed(true);
  };

  if (role !== "admin" || view.kind === "forbidden") {
    return (
      <section className="page">
        <h1>Audit log</h1>
        <p className="alert">Only admins can see the audit log.</p>
      </section>
    );
  }

  return (
    <section className="page">
      <h1>Audit log</h1>
      <div className="filters">
        <label>
          Actor kind
          <select
            value={filters.actorKind}
            onChange={(e) => change({ actorKind: ACTOR_KINDS.find((k) => k.value === e.target.value)?.value ?? "" })}
          >
            <option value="">All</option>
            {ACTOR_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Table
          <select value={filters.table} onChange={(e) => change({ table: e.target.value })}>
            <option value="">All</option>
            {TABLES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          From
          <input type="date" value={filters.from} onChange={(e) => change({ from: e.target.value })} />
        </label>
        <label>
          To
          <input type="date" value={filters.to} onChange={(e) => change({ to: e.target.value })} />
        </label>
        <button type="button" className="button secondary" onClick={() => change(NO_FILTERS)}>
          Clear
        </button>
      </div>
      {view.kind === "loading" && (
        <p className="muted" role="status">
          Loading...
        </p>
      )}
      {view.kind === "error" && (
        <div>
          <p className="alert" role="alert">
            We couldn't load the audit log.
          </p>
          <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}
      {view.kind === "ready" && view.events.length === 0 && <p className="muted">No events match these filters.</p>}
      {view.kind === "ready" && view.events.length > 0 && (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Actor</th>
                <th>Operation</th>
                <th>Table</th>
                <th>Row</th>
                <th>Changed columns</th>
              </tr>
            </thead>
            <tbody>
              {view.events.map((e) => (
                <tr key={e.id}>
                  <td>{formatTime.format(new Date(e.occurredAt))}</td>
                  <td>{actorLabel(e)}</td>
                  <td>{e.operation}</td>
                  <td>{e.table}</td>
                  <td>{e.rowId}</td>
                  <td>{e.changedColumns.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {moreFailed && (
            <p className="alert" role="alert">
              We couldn't load more events.
            </p>
          )}
          {view.nextCursor !== null && (
            <button type="button" className="button" disabled={loadingMore} onClick={() => void loadMore()}>
              Load more
            </button>
          )}
        </>
      )}
    </section>
  );
}
