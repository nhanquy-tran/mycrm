import { describe, expect, it, vi } from "vitest";
import { createTick } from "./tick";

describe("worker tick", () => {
  it("CAP-67 release follows a failing sync and an overlapping tick is skipped", async () => {
    const order: string[] = [];
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const sync = vi.fn(async () => {
      order.push("sync");
      throw new Error("sync failed");
    });
    const release = vi.fn(async () => {
      order.push("release");
      await gate;
    });
    const onError = vi.fn();
    const tick = createTick(
      [
        { name: "capture-sync", run: sync },
        { name: "capture-release", run: release },
      ],
      onError,
    );

    const first = tick();
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
    await tick();

    expect(sync).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);

    open();
    await first;

    expect(order).toEqual(["sync", "release"]);
    expect(onError).toHaveBeenCalledWith("capture-sync", expect.any(Error));
  });
});
