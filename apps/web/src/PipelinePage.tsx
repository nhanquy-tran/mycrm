import { useEffect, useState } from "react";
import type { CompanyView, DealView, PipelineStageView, WorkspaceRole } from "@mycrm/shared";
import type { RecordsApi } from "./api";

type Board = { stages: PipelineStageView[]; companies: CompanyView[]; deals: DealView[]; next: string | null };

export function PipelinePage({ role, records }: { role: WorkspaceRole; records: RecordsApi }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [moving, setMoving] = useState<Set<string>>(new Set());
  const canMove = role !== "viewer";

  useEffect(() => {
    let live = true;
    void (async () => {
      const [stages, deals, companies] = await Promise.all([
        records.listPipelineStages(),
        records.listDeals(),
        records.listCompanies(),
      ]);
      if (!live) return;
      if (stages.kind !== "ok" || deals.kind !== "ok") {
        setState("failed");
        return;
      }
      setBoard({
        stages: stages.value.items,
        companies: companies.kind === "ok" ? companies.value.items : [],
        deals: deals.value.items,
        next: deals.value.next,
      });
      setState("ready");
    })();
    return () => {
      live = false;
    };
  }, [records, attempt]);

  const setStage = (id: string, stageId: string | null) =>
    setBoard((b) => (b === null ? b : { ...b, deals: b.deals.map((d) => (d.id === id ? { ...d, stageId } : d)) }));
  const setBusy = (id: string, busy: boolean) =>
    setMoving((prev) => {
      const copy = new Set(prev);
      if (busy) copy.add(id);
      else copy.delete(id);
      return copy;
    });

  const move = async (deal: DealView, value: string) => {
    const target = value === "" ? null : value;
    if (target === deal.stageId) return;
    const previous = deal.stageId;
    setNotice(null);
    setBusy(deal.id, true);
    setStage(deal.id, target);
    const r = await records.moveDeal(deal.id, target);
    setBusy(deal.id, false);
    if (r.kind === "ok") setStage(deal.id, r.value.stageId);
    else {
      setStage(deal.id, previous);
      setNotice(`Could not move ${deal.name}. It is back where it was.`);
    }
  };

  const loadMore = async () => {
    if (board === null) return;
    setNotice(null);
    const r = await records.listDeals(board.next);
    if (r.kind === "ok") {
      const more = r.value;
      setBoard((b) => (b === null ? b : { ...b, deals: [...b.deals, ...more.items], next: more.next }));
    } else setNotice("Could not load more deals.");
  };

  if (state === "loading") {
    return (
      <p className="page muted" role="status">
        Loading…
      </p>
    );
  }
  if (state === "failed" || board === null) {
    return (
      <section className="page">
        <p className="alert" role="alert">
          We couldn't load the pipeline.
        </p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setState("loading");
            setAttempt((n) => n + 1);
          }}
        >
          Retry
        </button>
      </section>
    );
  }

  const known = new Set(board.stages.map((s) => s.id));
  const columns: { id: string | null; name: string; deals: DealView[] }[] = [
    ...board.stages.map((s) => ({ id: s.id as string | null, name: s.name, deals: board.deals.filter((d) => d.stageId === s.id) })),
    { id: null, name: "No stage", deals: board.deals.filter((d) => d.stageId === null || !known.has(d.stageId)) },
  ];

  return (
    <section className="page">
      <h1>Pipeline</h1>
      {notice !== null && (
        <p className="alert" role="alert">
          {notice}
        </p>
      )}
      <div className="board" style={{ display: "flex", gap: "1rem", alignItems: "flex-start", overflowX: "auto" }}>
        {columns.map((col) => (
          <section key={col.id ?? "none"} className="board-column" style={{ minWidth: "14rem" }}>
            <h2>{col.name}</h2>
            <ul style={{ listStyle: "none", padding: 0 }}>
              {col.deals.map((d) => (
                <li key={d.id} className="card">
                  <a href={`/deals/${d.id}`}>{d.name}</a>
                  <div className="muted">{d.amount ?? ""}</div>
                  <div className="muted">{board.companies.find((c) => c.id === d.companyId)?.name ?? ""}</div>
                  {canMove && (
                    <select
                      aria-label={`Move to (${d.name})`}
                      value={known.has(d.stageId ?? "") ? (d.stageId ?? "") : ""}
                      disabled={moving.has(d.id)}
                      onChange={(e) => void move(d, e.target.value)}
                    >
                      <option value="">No stage</option>
                      {board.stages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {board.next !== null && (
        <button type="button" className="button secondary" onClick={() => void loadMore()}>
          Load more
        </button>
      )}
    </section>
  );
}
