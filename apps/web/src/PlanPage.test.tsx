import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PlanUsageView } from "@mycrm/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanPage } from "./PlanPage";
import type { PlanApi } from "./planApi";

afterEach(cleanup);

const view = (over: Partial<PlanUsageView["usage"]["actionClasses"]> = {}): PlanUsageView => ({
  plan: "pro",
  entitlements: { maxDoAndTellClasses: null, allowDoSilently: true, weeklyMemoryReview: true, auditExport: false },
  usage: {
    actionClasses: { used: 2, limit: null, reached: false, ...over },
    aiSpend: { month: "2026-12", spentUsd: 4.5, capUsd: 20, percent: 22, state: "normal" },
    people: { count: 3, limit: null },
  },
});

const planOf = (...results: Awaited<ReturnType<PlanApi["get"]>>[]): PlanApi => {
  const get = vi.fn<PlanApi["get"]>();
  for (const r of results) get.mockResolvedValueOnce(r);
  return { get };
};

describe("PlanPage", () => {
  it("PLN-44 the page shows plan and usage", async () => {
    const { container } = render(<PlanPage role="member" plan={planOf({ kind: "ok", usage: view() })} />);
    await screen.findByText(/Pro/);
    const text = container.textContent ?? "";
    expect(text).toContain("Pro");
    expect(text).toMatch(/autonomy/i);
    expect(text).toMatch(/weekly memory review/i);
    expect(text).toMatch(/audit export/i);
    expect(text).toContain("2 action classes");
    expect(text).toContain("$4.50 of $20.00");
    expect(text).toContain("3 people, no limit");
  });

  it("PLN-45 reached limit has no upgrade button", async () => {
    const free: PlanUsageView = { ...view({ used: 2, limit: 1, reached: true }), plan: "free" };
    const { container } = render(<PlanPage role="member" plan={planOf({ kind: "ok", usage: free })} />);
    await screen.findByText(/workspace owner/i);
    expect(container.textContent).toMatch(/limit/i);
    expect(screen.queryAllByRole("button", { name: /upgrade|buy|checkout/i })).toEqual([]);
    expect(screen.queryAllByRole("link", { name: /upgrade|buy|checkout/i })).toEqual([]);
  });

  it("PLN-46 error shows retry and 403 shows a refusal", async () => {
    const plan = planOf({ kind: "error" }, { kind: "ok", usage: view() });
    const first = render(<PlanPage role="member" plan={plan} />);
    await screen.findByRole("alert");
    expect(first.container.textContent).not.toContain("$4.50");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(first.container.textContent).toContain("$4.50 of $20.00"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(plan.get).toHaveBeenCalledTimes(2);
    first.unmount();

    const second = render(<PlanPage role="member" plan={planOf({ kind: "forbidden" })} />);
    await screen.findByText("Only members can see the plan.");
    expect(second.container.textContent).not.toContain("$");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});
