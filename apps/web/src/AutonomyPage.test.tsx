import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTION_CLASSES, DEFAULT_AUTONOMY } from "@mycrm/shared";
import type { ActionClass, AutonomyLevel, AutonomySettingView, WorkspaceRole } from "@mycrm/shared";
import type { AutonomyApi, AutonomyUpdateResult } from "./api";
import { AutonomyPage } from "./AutonomyPage";

const LABELS: Record<ActionClass, string> = {
  read: "Read",
  internal_write: "Internal write",
  record_create: "Create records",
  merge: "Merge",
  stage_move: "Move stage",
  external_send: "External send",
  delete: "Delete",
  settings: "Settings",
};
const LEVEL_NAMES: Record<AutonomyLevel, RegExp> = {
  suggest: /^Suggest/,
  do_and_tell: /^Do and tell me/,
  do_silently: /^Do silently/,
  off: /^Off/,
};

const eight = (over: Partial<Record<ActionClass, AutonomyLevel>> = {}): AutonomySettingView[] =>
  ACTION_CLASSES.map((actionClass) => {
    const set = over[actionClass];
    return { actionClass, level: set ?? DEFAULT_AUTONOMY[actionClass], source: set ? ("set" as const) : ("default" as const) };
  });

function fake(over: Partial<AutonomyApi> = {}): AutonomyApi {
  return {
    list: vi.fn(async () => ({ kind: "ok" as const, settings: eight({ merge: "off" }) })),
    update: vi.fn(async (actionClass: ActionClass, level: AutonomyLevel): Promise<AutonomyUpdateResult> => ({
      kind: "ok",
      setting: { actionClass, level, source: "set" },
    })),
    ...over,
  };
}

const group = (cls: ActionClass) => screen.getByRole("group", { name: LABELS[cls] });
const radio = (cls: ActionClass, level: AutonomyLevel) =>
  within(group(cls)).getByRole("radio", { name: LEVEL_NAMES[level] }) as HTMLInputElement;
const open = (role: WorkspaceRole, api: AutonomyApi) => render(<AutonomyPage role={role} autonomy={api} />);

afterEach(cleanup);

describe("AutonomyPage", () => {
  it("DEC-11 an admin sees eight rows with the current levels", async () => {
    open("admin", fake());
    await screen.findByRole("group", { name: "Merge" });

    const groups = screen.getAllByRole("group");
    expect(groups).toHaveLength(8);
    expect(groups.map((g) => within(g).getAllByRole("radio").length)).toEqual(Array(8).fill(4));
    const order = ACTION_CLASSES.map((c) => LABELS[c]);
    expect(groups.map((g) => g.querySelector("legend")?.textContent)).toEqual(order);

    expect(radio("merge", "off").checked).toBe(true);
    expect(within(group("merge")).queryByText("Default")).toBeNull();
    expect(radio("read", "do_silently").checked).toBe(true);
    expect(within(group("read")).getByText("Default")).toBeTruthy();
    for (const level of ["suggest", "do_and_tell", "do_silently", "off"] as const) {
      expect(within(group("delete")).getByRole("radio", { name: LEVEL_NAMES[level] })).toBeTruthy();
    }
  });

  it("DEC-12 a change is sent once and shown as saved", async () => {
    let release: (r: AutonomyUpdateResult) => void = () => {};
    const update = vi.fn(
      () =>
        new Promise<AutonomyUpdateResult>((resolve) => {
          release = resolve;
        }),
    );
    open("admin", fake({ update, list: vi.fn(async () => ({ kind: "ok" as const, settings: eight() })) }));
    await screen.findByRole("group", { name: "Merge" });

    fireEvent.click(radio("merge", "off"));
    await waitFor(() => expect(radio("merge", "suggest").disabled).toBe(true));
    fireEvent.click(radio("merge", "suggest"));
    for (const level of ["suggest", "do_and_tell", "do_silently", "off"] as const) {
      expect(radio("merge", level).disabled).toBe(true);
    }
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith("merge", "off");

    await act(async () => {
      release({ kind: "ok", setting: { actionClass: "merge", level: "off", source: "set" } });
    });
    await waitFor(() => expect(within(group("merge")).getByText("Saved")).toBeTruthy());
    expect(radio("merge", "off").checked).toBe(true);
    expect(radio("merge", "suggest").disabled).toBe(false);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("DEC-13 server, plan and role failures revert the row", async () => {
    const update = vi
      .fn()
      .mockResolvedValueOnce({ kind: "error", reason: "failed" })
      .mockResolvedValueOnce({ kind: "error", reason: "forbidden" });
    open("admin", fake({ update, list: vi.fn(async () => ({ kind: "ok" as const, settings: eight() })) }));
    await screen.findByRole("group", { name: "Merge" });

    fireEvent.click(radio("merge", "off"));
    await waitFor(() => expect(within(group("merge")).getByRole("alert").textContent).toContain("Couldn't save. Please try again."));
    expect(radio("merge", "suggest").checked).toBe(true);
    expect(within(group("merge")).queryByText("Saved")).toBeNull();

    fireEvent.click(radio("merge", "off"));
    await waitFor(() =>
      expect(within(group("merge")).getByRole("alert").textContent).toContain("Only admins can change autonomy levels."),
    );
    expect(radio("merge", "suggest").checked).toBe(true);
    expect(within(group("merge")).queryByText("Saved")).toBeNull();
  });

  it("DEC-13 an exceeds-plan answer explains the free-plan cap", async () => {
    const update = vi.fn(async () => ({ kind: "error" as const, reason: "exceeds_plan" as const }));
    open("admin", fake({ update, list: vi.fn(async () => ({ kind: "ok" as const, settings: eight() })) }));
    await screen.findByRole("group", { name: "External send" });

    fireEvent.click(radio("external_send", "off"));
    await waitFor(() =>
      expect(within(group("external_send")).getByRole("alert").textContent).toContain(
        "External sends need approval on the free plan.",
      ),
    );
    expect(radio("external_send", "suggest").checked).toBe(true);
  });

  it("DEC-14 the higher external send levels are locked for an admin", async () => {
    const api = fake({ list: vi.fn(async () => ({ kind: "ok" as const, settings: eight() })) });
    open("admin", api);
    await screen.findByRole("group", { name: "External send" });

    fireEvent.click(radio("external_send", "do_silently"));
    fireEvent.click(radio("external_send", "do_and_tell"));
    expect(radio("external_send", "do_silently").disabled).toBe(true);
    expect(radio("external_send", "do_and_tell").disabled).toBe(true);
    expect(within(group("external_send")).getAllByText(/Locked on the free plan/).length).toBeGreaterThan(0);
    expect(radio("external_send", "suggest").checked).toBe(true);
    expect(api.update).not.toHaveBeenCalled();
  });

  it("DEC-15 a member and a viewer cannot change a level", async () => {
    for (const role of ["member", "viewer"] as const) {
      const api = fake();
      open(role, api);
      await screen.findByRole("group", { name: "Merge" });

      expect(screen.getAllByRole("group")).toHaveLength(8);
      expect(radio("merge", "off").checked).toBe(true);
      expect(radio("read", "do_silently").checked).toBe(true);
      expect(screen.getByText("Only admins can change autonomy levels.")).toBeTruthy();
      for (const r of screen.getAllByRole("radio")) expect((r as HTMLInputElement).disabled).toBe(true);

      fireEvent.click(radio("merge", "suggest"));
      expect(api.update).not.toHaveBeenCalled();
      expect(radio("merge", "off").checked).toBe(true);
      cleanup();
    }
  });

  it("DEC-16 a failed load offers retry and then shows the rows", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ kind: "error" })
      .mockResolvedValueOnce({ kind: "ok", settings: eight() });
    open("admin", fake({ list }));

    expect(await screen.findByText("We can't load autonomy settings right now.")).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await screen.findByRole("group", { name: "Merge" });
    expect(screen.getAllByRole("group")).toHaveLength(8);
    expect(screen.queryByText("We can't load autonomy settings right now.")).toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
  });
});
