import { useCallback, useEffect, useState } from "react";
import type { BackfillProgress } from "@mycrm/shared";
import type { BackfillApi } from "./api";

const POLL_MS = 5000;

type State = { kind: "loading" } | { kind: "hidden" } | { kind: "unavailable" } | { kind: "ok"; view: BackfillProgress };

function timeLeft(seconds: number | null): string {
  if (seconds === null) return "Estimating...";
  return `About ${Math.max(1, Math.round(seconds / 60))} minutes left (estimate)`;
}

export function BackfillPanel({ client }: { client: BackfillApi }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  const start = useCallback(async () => {
    setState({ kind: "loading" });
    const r = await client.start();
    setState(r.kind === "ok" ? { kind: "ok", view: r.value } : r.kind === "unavailable" ? { kind: "unavailable" } : { kind: "hidden" });
  }, [client]);

  useEffect(() => {
    void start();
  }, [start]);

  const running = state.kind === "ok" && state.view.status === "running";
  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void client.get().then((r) => {
        if (cancelled) return;
        setState(r.kind === "ok" ? { kind: "ok", view: r.value } : r.kind === "unavailable" ? { kind: "unavailable" } : { kind: "hidden" });
      });
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, running, state]);

  if (state.kind === "hidden" || state.kind === "loading") return null;
  if (state.kind === "unavailable") {
    return (
      <div>
        <p className="alert" role="alert">
          We can't load the mail import right now
        </p>
        <button type="button" className="button" onClick={() => void start()}>
          Retry
        </button>
      </div>
    );
  }

  const { view } = state;
  return (
    <section>
      <h2>Mail import</h2>
      {view.status === "done" ? (
        <p>Done: {view.processed} messages read</p>
      ) : (
        <>
          <progress max={100} value={view.percent} aria-label="Mail import progress" />
          <p>
            <span>{view.percent}%</span>
          </p>
          <p className="muted">{timeLeft(view.secondsRemaining)}</p>
          <p className="muted">The total is Gmail's approximate count of your last 90 days of mail.</p>
          {view.stalled && <p className="muted">Paused, retrying; reconnect Google if this stays</p>}
        </>
      )}
    </section>
  );
}
