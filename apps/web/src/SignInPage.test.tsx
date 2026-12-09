import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SignInPage } from "./SignInPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("sign-in page", () => {
  it("WSP-74 closed message is shown", () => {
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    render(<SignInPage error="signups_closed" />);
    expect(screen.getByRole("alert").textContent).toBe(
      "Sign-ups are closed on this server. Ask your admin for an invitation link.",
    );
    expect(screen.getByRole("link", { name: "Sign in with Google" }).getAttribute("href")).toBe("/api/auth/google/start");
  });
});
