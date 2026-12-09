import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MeResponse } from "@mycrm/shared";
import type { ApiClient } from "./api";
import type { OnboardingApi } from "./onboardingApi";
import { Root } from "./Root";

const admin: MeResponse = {
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role: "admin",
};

const api = (): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me: admin })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

const QUESTIONS = ["q1", "q2", "q3", "q4", "q5"].map((id, i) => ({ id, text: `Question number ${i + 1}?` }));

afterEach(cleanup);

describe("PipelineInterviewPage", () => {
  it("ONB-48 propose and apply failures show alerts and keep the input", async () => {
    const apply = vi
      .fn<OnboardingApi["apply"]>()
      .mockResolvedValueOnce({ kind: "error", status: 409, error: "stages_exist" })
      .mockResolvedValueOnce({ kind: "error", status: 503, error: "unavailable" });
    const onboarding: OnboardingApi = {
      questions: vi.fn(async () => ({ kind: "ok" as const, value: QUESTIONS })),
      propose: vi.fn(async () => ({ kind: "error" as const, status: 503, error: "cap_reached" })),
      apply,
    };

    window.history.replaceState(null, "", "/setup/pipeline");
    render(<Root api={api()} onboarding={onboarding} navigate={vi.fn()} />);

    const field = (await screen.findByLabelText(QUESTIONS.map((q) => q.text)[0] as string)) as HTMLTextAreaElement | HTMLInputElement;
    fireEvent.change(field, { target: { value: "We quote then install" } });
    fireEvent.click(screen.getByRole("button", { name: "Suggest stages" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/cap|limit/i);
    expect(field.value).toBe("We quote then install");

    // the list stays editable: type two names by hand
    fireEvent.click(screen.getByRole("button", { name: "Add stage" }));
    fireEvent.click(screen.getByRole("button", { name: "Add stage" }));
    const inputs = screen.getAllByLabelText("Stage name") as HTMLInputElement[];
    expect(inputs).toHaveLength(2);
    fireEvent.change(inputs[0] as HTMLInputElement, { target: { value: "Lead" } });
    fireEvent.change(inputs[1] as HTMLInputElement,{ target: { value: "Won" } });

    fireEvent.click(screen.getByRole("button", { name: "Save stages" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/already has stages/i));
    fireEvent.click(screen.getByRole("button", { name: "Save stages" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/nothing was saved/i));

    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenNthCalledWith(1, ["Lead", "Won"]);
    expect(field.value).toBe("We quote then install");
    expect((screen.getAllByLabelText("Stage name") as HTMLInputElement[]).map((i) => i.value)).toEqual(["Lead", "Won"]);
    cleanup();

    const broken: OnboardingApi = { ...onboarding, questions: vi.fn(async () => ({ kind: "error" as const, status: 503, error: "unavailable" })) };
    window.history.replaceState(null, "", "/setup/pipeline");
    render(<Root api={api()} onboarding={broken} navigate={vi.fn()} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Suggest stages" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save stages" })).toBeNull();
    expect(screen.queryByLabelText(QUESTIONS.map((q) => q.text)[0] as string)).toBeNull();
  });
});
