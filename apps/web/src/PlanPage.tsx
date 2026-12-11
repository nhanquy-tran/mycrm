import { useCallback, useEffect, useState } from "react";
import type { PlanName, PlanUsageView, WorkspaceRole } from "@mycrm/shared";
import type { PlanApi } from "./planApi";

const PLAN_LABELS: Record<PlanName, string> = { free: "Free", pro: "Pro", team: "Team" };
const usd = (n: number) => `$${n.toFixed(2)}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type State = { kind: "loading" } | { kind: "error" } | { kind: "forbidden" } | { kind: "ok"; usage: PlanUsageView };

export function PlanPage({ role, plan }: { role: WorkspaceRole; plan: PlanApi }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const allowed = role !== "viewer";
  const load = useCallback(() => {
    setState({ kind: "loading" });
    return plan.get().then((r) => setState(r));
  }, [plan]);
  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (!allowed || state.kind === "forbidden") {
    return (
      <section className="page">
        <h1>Plan</h1>
        <p className="muted">Only members can see the plan.</p>
      </section>
    );
  }
  if (state.kind === "loading") {
    return (
      <section className="page">
        <h1>Plan</h1>
        <p className="muted">Loading…</p>
      </section>
    );
  }
  if (state.kind === "error") {
    return (
      <section className="page">
        <h1>Plan</h1>
        <p className="alert" role="alert">
          We could not load the plan. Please try again.
        </p>
        <button type="button" className="button" onClick={() => void load()}>
          Retry
        </button>
      </section>
    );
  }

  const { entitlements: e, usage } = state.usage;
  const classes = usage.actionClasses;
  const spend = usage.aiSpend;
  const yesNo = (b: boolean) => (b ? "Included" : "Not included");
  return (
    <section className="page">
      <h1>Plan</h1>
      <p>
        Your workspace is on the <strong>{PLAN_LABELS[state.usage.plan]}</strong> plan.
      </p>
      <h2>What the plan includes</h2>
      <table className="table">
        <tbody>
          <tr>
            <th scope="row">Autonomy: do and tell</th>
            <td>{e.maxDoAndTellClasses === null ? "No limit on action classes" : `Up to ${plural(e.maxDoAndTellClasses, "action class", "action classes")} raised above the default`}</td>
          </tr>
          <tr>
            <th scope="row">Autonomy: do silently</th>
            <td>{yesNo(e.allowDoSilently)}</td>
          </tr>
          <tr>
            <th scope="row">Weekly memory review</th>
            <td>{yesNo(e.weeklyMemoryReview)}</td>
          </tr>
          <tr>
            <th scope="row">Audit export</th>
            <td>{yesNo(e.auditExport)}</td>
          </tr>
        </tbody>
      </table>
      <h2>What the workspace has used</h2>
      <ul>
        <li>
          Autonomy: {plural(classes.used, "action class", "action classes")} raised to do and tell or above
          {classes.limit === null ? ", no limit" : ` of ${classes.limit} allowed`}
        </li>
        <li>
          AI spend in {spend.month}: {usd(spend.spentUsd)} of {usd(spend.capUsd)} ({spend.percent}%)
        </li>
        <li>{plural(usage.people.count, "person", "people")}, no limit</li>
      </ul>
      {classes.reached && (
        <p className="banner">
          This workspace has reached the plan limit for autonomy. Nothing is blocked. To change the plan, contact the workspace owner.
        </p>
      )}
    </section>
  );
}
