import { useCallback, useEffect, useState } from "react";
import type { BriefTaskView, BriefView } from "@mycrm/shared";
import type { BriefApi } from "./api";

const REASON_LABELS: Record<string, string> = {
  no_activity: "No activity for 14 days",
  stage_stale: "Stage unchanged for 21 days",
  overdue_tasks: "Overdue task",
};

type State = { kind: "loading" } | { kind: "error" } | { kind: "ready"; view: BriefView };

function taskHref(t: BriefTaskView): string | null {
  if (t.contactId !== null) return `/contacts/${t.contactId}`;
  if (t.companyId !== null) return `/companies/${t.companyId}`;
  if (t.dealId !== null) return `/deals/${t.dealId}`;
  return null;
}

const day = (iso: string) => iso.slice(0, 10);

export function BriefPage({ brief, navigate }: { brief: BriefApi; navigate: (path: string) => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void brief.get().then((r) => {
      if (!live) return;
      if (r.kind === "ok") setState({ kind: "ready", view: r.value });
      else if (r.kind === "unauthenticated") navigate("/sign-in");
      else setState({ kind: "error" });
    });
    return () => {
      live = false;
    };
  }, [brief, navigate, attempt]);

  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  if (state.kind === "loading") {
    return (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="page">
        <p className="alert" role="alert">
          We couldn't load your brief.
        </p>
        <button type="button" className="button" onClick={retry}>
          Retry
        </button>
      </div>
    );
  }
  const { tasks, atRisk, truncated } = state.view;
  return (
    <section className="page">
      <h1>Today</h1>
      {tasks.length === 0 && atRisk.length === 0 && <p className="muted">Nothing needs you today.</p>}
      {tasks.length > 0 && (
        <>
          <h2>Tasks</h2>
          <table className="table">
            <tbody>
              {tasks.map((t) => {
                const href = taskHref(t);
                return (
                  <tr key={t.id}>
                    <td>{href === null ? t.title : <a href={href}>{t.title}</a>}</td>
                    <td className="muted">{`Due ${day(t.dueAt)}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      {atRisk.length > 0 && (
        <>
          <h2>Deals at risk</h2>
          <table className="table">
            <tbody>
              {atRisk.map((d) => (
                <tr key={d.id}>
                  <td>
                    <a href={`/deals/${d.id}`}>{d.name}</a>
                    <div className="muted">
                      {[d.stageName, d.companyName].filter((x) => x).join(" · ")}
                      {d.amount !== null ? ` · ${d.amount}` : ""}
                    </div>
                  </td>
                  <td>
                    {d.reasons.map((r) =>
                      REASON_LABELS[r] === undefined ? null : (
                        <div key={r}>{REASON_LABELS[r]}</div>
                      ),
                    )}
                    <div>{d.reason}</div>
                    <div className="muted">
                      {d.lastActivity === null ? "No recorded activity" : `Last activity: ${d.lastActivity.kind}, ${day(d.lastActivity.at)}`}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {truncated && <p className="muted">More deals may be at risk than are shown.</p>}
    </section>
  );
}
