import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionClass, ProposalView, WorkspaceRole } from "@mycrm/shared";
import type { ProposalsApi } from "./api";

type InboxPageProps = { role: WorkspaceRole; proposals: ProposalsApi; onDecided?: () => void };

const CLASS_LABELS: Record<ActionClass, string> = {
  read: "Read",
  internal_write: "Internal write",
  record_create: "Create records",
  merge: "Merge",
  stage_move: "Move stage",
  external_send: "External send",
  delete: "Delete",
  settings: "Settings",
};
const SOURCE_LABELS: Record<string, string> = {
  message: "Message",
  event: "Event",
  transcript: "Transcript",
  note: "Note",
  instruction: "Typed request",
};
const MAX_BATCH = 50;
const KEPT_MESSAGES: Record<string, string> = {
  refused: "You can't approve this action.",
  no_handler: "This action can't run yet.",
};
const FAILED_MESSAGE = "Couldn't complete. Try again.";

const classLabel = (c: string) => (CLASS_LABELS as Record<string, string>)[c] ?? c;
const sourceLabel = (s: string) => SOURCE_LABELS[s] ?? s;

export function InboxPage({ role, proposals, onDecided }: InboxPageProps) {
  const allowed = role === "admin" || role === "member";
  const [rows, setRows] = useState<ProposalView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [moreFailed, setMoreFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [batchFailed, setBatchFailed] = useState(false);
  const [notices, setNotices] = useState<{ decided: boolean; stale: boolean }>({ decided: false, stale: false });
  const [rowMessages, setRowMessages] = useState<Record<string, string>>({});
  const inFlight = useRef(false);

  const generation = useRef(0);
  const decidedIds = useRef(new Set<string>());

  const load = useCallback(async () => {
    const run = ++generation.current;
    setState("loading");
    setLoadingMore(false);
    setMoreFailed(false);
    const r = await proposals.list({ limit: 50 });
    if (run !== generation.current) return;
    if (r.kind === "ok") {
      setRows(r.rows);
      setNext(r.next);
      setState("ready");
    } else {
      setState("error");
    }
  }, [proposals]);

  const loadMore = useCallback(
    async (cursor: string) => {
      const run = generation.current;
      setLoadingMore(true);
      setMoreFailed(false);
      const r = await proposals.list({ cursor, limit: 50 });
      if (run !== generation.current) return;
      setLoadingMore(false);
      if (r.kind !== "ok") {
        setMoreFailed(true);
        return;
      }
      setRows((cur) => {
        const have = new Set(cur.map((x) => x.id));
        return [...cur, ...r.rows.filter((x) => !have.has(x.id) && !decidedIds.current.has(x.id))];
      });
      setNext(r.next);
    },
    [proposals],
  );

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  useEffect(() => {
    if (state === "ready" && rows.length === 0 && next && !loadingMore && !moreFailed) void loadMore(next);
  }, [state, rows.length, next, loadingMore, moreFailed, loadMore]);

  if (!allowed) return <p className="page muted">Only members and admins can review proposals.</p>;

  const shown = filter === "all" ? rows : rows.filter((r) => r.actionClass === filter);
  const count = selected.size;
  const tooMany = count > MAX_BATCH;

  const changeFilter = (value: string) => {
    setFilter(value);
    if (value === "all") return;
    const visible = new Set(rows.filter((r) => r.actionClass === value).map((r) => r.id));
    setSelected((cur) => new Set([...cur].filter((id) => visible.has(id))));
  };

  const toggle = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const decide = async (decision: "approve" | "reject") => {
    if (inFlight.current || count < 1 || tooMany) return;
    inFlight.current = true;
    setBusy(true);
    setBatchFailed(false);
    const ids = rows.filter((r) => selected.has(r.id)).map((r) => r.id);
    const r = await proposals.decide(decision, ids);
    inFlight.current = false;
    setBusy(false);
    if (r.kind !== "ok") {
      setBatchFailed(true);
      return;
    }
    const remove = new Set<string>();
    const messages: Record<string, string> = {};
    let decided = false;
    let stale = false;
    for (const { id, outcome } of r.results) {
      if (outcome === "done" || outcome === "rejected") remove.add(id);
      else if (outcome === "not_pending" || outcome === "not_found") {
        remove.add(id);
        decided = true;
      } else if (outcome === "stale") {
        remove.add(id);
        stale = true;
      } else messages[id] = KEPT_MESSAGES[outcome] ?? FAILED_MESSAGE;
    }
    for (const id of remove) decidedIds.current.add(id);
    setRows((cur) => cur.filter((x) => !remove.has(x.id)));
    setSelected((cur) => new Set([...cur].filter((id) => !remove.has(id))));
    setRowMessages((cur) => {
      const kept = Object.entries(cur).filter(([id]) => !remove.has(id));
      return { ...Object.fromEntries(kept), ...messages };
    });
    setNotices((cur) => ({ decided: cur.decided || decided, stale: cur.stale || stale }));
    onDecided?.();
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
          We can't load the inbox right now.
        </p>
        <button type="button" className="button" onClick={() => void load()}>
          Retry
        </button>
      </div>
    );
  }
  if (rows.length === 0 && next && !moreFailed) {
    return (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }
  if (rows.length === 0 && !next) {
    return (
      <section className="page">
        <h1>Inbox</h1>
        <p className="muted">Nothing waiting for you.</p>
        {notices.decided && <p className="muted">Some items were already decided.</p>}
        {notices.stale && <p className="muted">Some items were out of date and were rejected.</p>}
      </section>
    );
  }

  return (
    <section className="page">
      <h1>Inbox</h1>
      <div className="filters">
        <label>
          Class{" "}
          <select value={filter} onChange={(e) => changeFilter(e.target.value)}>
            <option value="all">All classes</option>
            {(Object.keys(CLASS_LABELS) as ActionClass[]).map((c) => (
              <option key={c} value={c} label={CLASS_LABELS[c]} />
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={() => setSelected(new Set(shown.map((r) => r.id)))}
        >
          Select all shown
        </button>
        <button
          type="button"
          className="button"
          disabled={busy || count < 1 || tooMany}
          onClick={() => void decide("approve")}
        >
          Approve selected
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={busy || count < 1 || tooMany}
          onClick={() => void decide("reject")}
        >
          Reject selected
        </button>
      </div>
      {tooMany && <p className="muted">Select at most 50 at a time.</p>}
      {batchFailed && (
        <p className="alert" role="alert">
          Couldn't save your decisions. Please try again.
        </p>
      )}
      {notices.decided && <p className="muted">Some items were already decided.</p>}
      {notices.stale && <p className="muted">Some items were out of date and were rejected.</p>}
      <table className="table">
        <tbody>
          {shown.map((r) => (
            <tr key={r.id}>
              <td>
                <input
                  type="checkbox"
                  aria-label={`Select ${r.summary}`}
                  checked={selected.has(r.id)}
                  disabled={busy}
                  onChange={() => toggle(r.id)}
                />
              </td>
              <td>{classLabel(r.actionClass)}</td>
              <td>
                <div>{r.summary}</div>
                {r.evidenceQuote === null ? (
                  <p className="muted">Source removed</p>
                ) : (
                  <blockquote>{r.evidenceQuote}</blockquote>
                )}
                {rowMessages[r.id] && <div className="muted">{rowMessages[r.id]}</div>}
              </td>
              <td>{sourceLabel(r.sourceType)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {moreFailed && (
        <p className="alert" role="alert">
          We can't load the inbox right now.
        </p>
      )}
      {next && (
        <button type="button" className="button secondary" disabled={loadingMore} onClick={() => void loadMore(next)}>
          Load more
        </button>
      )}
    </section>
  );
}
