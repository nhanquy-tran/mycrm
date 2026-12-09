import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "./api";
import { Root } from "./Root";

const api = (): ApiClient => ({
  me: vi.fn(async () => ({ kind: "unauthenticated" as const })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

const WS = "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b";
const TOKEN = "abc_DEF-123";

afterEach(cleanup);

describe("AcceptInvitePage", () => {
  it("WSP-48 the accept page links to sign-in with the invitation", () => {
    window.history.replaceState(null, "", `/invite/${WS}/${TOKEN}`);
    const a = api();
    render(<Root api={a} navigate={vi.fn()} />);
    const link = screen.getByRole("link", { name: "Sign in with Google to accept" });
    expect(link.getAttribute("href")).toBe(`/api/auth/google/start?invite=${WS}.${TOKEN}`);
    expect(a.me).not.toHaveBeenCalled();
  });

  it("WSP-48 the sign-in page explains invitation errors", () => {
    window.history.replaceState(null, "", "/sign-in?error=invite_invalid");
    const first = render(<Root api={api()} navigate={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("This invitation link is no longer valid. Ask your admin for a new one.");
    first.unmount();

    window.history.replaceState(null, "", "/sign-in?error=invite_email_mismatch");
    render(<Root api={api()} navigate={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe(
      "This invitation is for a different email address. Sign in with the invited Google account.",
    );
  });

  it("WSP-48 the accept page sends no referrer", () => {
    window.history.replaceState(null, "", `/invite/${WS}/${TOKEN}`);
    const meta = () => document.head.querySelector('meta[name="referrer"]');
    expect(meta()).toBeNull();
    const view = render(<Root api={api()} navigate={vi.fn()} />);
    expect(meta()?.getAttribute("content")).toBe("no-referrer");
    expect(screen.getByRole("link", { name: "Sign in with Google to accept" }).getAttribute("rel")).toContain("noreferrer");
    view.unmount();
    expect(meta()).toBeNull();
  });
});
