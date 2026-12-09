import { describe, expect, it, vi } from "vitest";
import { runOnce } from "./worker";

describe("runOnce", () => {
  it("keeps running the other jobs when one fails", async () => {
    const onError = vi.fn();
    const ok = await runOnce(
      [
        { name: "a", run: async () => {} },
        { name: "b", run: async () => { throw new Error("boom"); } },
        { name: "c", run: async () => {} },
      ],
      onError,
    );
    expect(ok).toBe(2);
    expect(onError).toHaveBeenCalledWith("b", expect.any(Error));
  });
});
