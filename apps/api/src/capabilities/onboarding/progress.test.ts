import { describe, expect, it } from "vitest";
import { backfillProgress } from "./progress";

const T = new Date("2026-01-01T12:00:00Z");
const ago = (ms: number) => new Date(T.getTime() - ms);
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

describe("backfillProgress", () => {
  it("ONB-23 progress reports percent, remaining time and stalled", () => {
    // (1) floor(100*250/1000)=25; remaining round((1000-250)*100/250)=300 s
    expect(
      backfillProgress({ status: "running", processed: 250, totalEstimate: 1000, startedAt: ago(100 * SEC), updatedAt: T }, T),
    ).toEqual({
      status: "running",
      processed: 250,
      estimate: 1000,
      percent: 25,
      secondsRemaining: 300,
      stalled: false,
      startedAt: ago(100 * SEC).toISOString(),
    });

    // (2) processed above the estimate raises the estimate to 1200; floor(100*1200/1200)=100 capped at 99; 11 min > 10 min
    const over = backfillProgress({ status: "running", processed: 1200, totalEstimate: 1000, startedAt: ago(HOUR), updatedAt: ago(11 * MIN) }, T);
    expect(over).toMatchObject({ estimate: 1200, percent: 99, stalled: true, secondsRemaining: 0 });

    // (3) exactly 10 minutes is not stalled
    const edge = backfillProgress({ status: "running", processed: 10, totalEstimate: 100, startedAt: ago(HOUR), updatedAt: ago(10 * MIN) }, T);
    expect(edge.stalled).toBe(false);
    expect(backfillProgress({ status: "running", processed: 10, totalEstimate: 100, startedAt: ago(HOUR), updatedAt: ago(10 * MIN + 1) }, T).stalled).toBe(true);

    // (4) done: 100, no time remaining, never stalled even a day after the last update
    const done = backfillProgress({ status: "done", processed: 80, totalEstimate: 80, startedAt: ago(2 * 24 * HOUR), updatedAt: ago(24 * HOUR) }, T);
    expect(done).toMatchObject({ status: "done", percent: 100, secondsRemaining: null, stalled: false });
  });

  it("ONB-23 percent floors, caps at 99 and is 0 without an estimate or progress", () => {
    const running = (processed: number, totalEstimate: number | null, startedAgo = 10 * SEC) =>
      backfillProgress({ status: "running", processed, totalEstimate, startedAt: ago(startedAgo), updatedAt: T }, T);

    // floor(100*3/7)=42; remaining round((7-3)*90/3)=120 s
    expect(running(3, 7, 90 * SEC)).toMatchObject({ percent: 42, secondsRemaining: 120 });
    // floor(100*999/1000)=99 and round((1000-999)*10/999)=0.01 -> 0
    expect(running(999, 1000)).toMatchObject({ percent: 99, secondsRemaining: 0 });
    // no estimate: 0 percent, estimate stays null, but nothing processed means no rate
    expect(running(0, null)).toMatchObject({ percent: 0, estimate: null, secondsRemaining: null });
    expect(running(0, 0)).toMatchObject({ percent: 0, secondsRemaining: null });
    // nothing processed yet: no rate, so no remaining time
    expect(running(0, 500).secondsRemaining).toBeNull();
    // processed 10 of 10 estimate would be 100 and is capped to 99 while running
    expect(running(10, 10).percent).toBe(99);
  });
});
