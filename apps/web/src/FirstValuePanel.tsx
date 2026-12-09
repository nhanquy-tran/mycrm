import { useEffect, useState } from "react";
import type { FirstValueView } from "@mycrm/shared";
import type { FirstValueApi, FirstValueResult } from "./api";

const POLL_MS = 5000;

type State =
  | { kind: "loading" }
  | { kind: "hidden" }
  | { kind: "ok"; view: FirstValueView; failed: boolean }
  | { kind: "failed" };

function next(prev: State, r: FirstValueResult): State {
  if (r.kind === "ok") return { kind: "ok", view: r.value, failed: false };
  if (r.kind === "unavailable") return prev.kind === "ok" ? { ...prev, failed: true } : { kind: "failed" };
  return { kind: "hidden" };
}

export function FirstValuePanel({ client }: { client: FirstValueApi }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tickOnce = () => {
      void client.get().then((r) => {
        if (cancelled) return;
        setState((prev) => next(prev, r));
        if (r.kind === "ok" && (!r.value.ready || r.value.backfillStatus === "running")) {
          timer = setTimeout(tickOnce, POLL_MS);
        }
      });
    };
    tickOnce();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, attempt]);

  if (state.kind === "hidden" || state.kind === "loading") return null;

  const alert = (
    <>
      <p className="alert" role="alert">
        We can't load your first records right now
      </p>
      <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
        Retry
      </button>
    </>
  );
  if (state.kind === "failed") return <div>{alert}</div>;

  const { view } = state;
  return (
    <section>
      {state.failed && alert}
      {view.ready ? (
        <>
          {view.withinTarget && view.elapsedSeconds !== null && (
            <p>Ready, {Math.max(1, Math.round(view.elapsedSeconds / 60))} minutes since you connected</p>
          )}
          <h2>Active deals</h2>
          <ul>
            {view.deals.map((d) => (
              <li key={d.id}>
                {d.name}
                {d.stageName && <span className="muted"> · {d.stageName}</span>}
                {d.companyName && <span className="muted"> · {d.companyName}</span>}
                {d.amount && <span className="muted"> · {d.amount}</span>}
              </li>
            ))}
          </ul>
          <h2>Key contacts</h2>
          <ul>
            {view.contacts.map((c) => (
              <li key={c.id}>
                {c.fullName}
                {c.email && <span className="muted"> · {c.email}</span>}
                {c.companyName && <span className="muted"> · {c.companyName}</span>}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="muted">Nothing yet; we are still reading your mail</p>
      )}
    </section>
  );
}
