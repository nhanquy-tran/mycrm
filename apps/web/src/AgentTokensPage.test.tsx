import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentTokenView, MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { AgentTokensApi, AgentTokensResult, CreatedAgentToken } from "./api";
import { AgentTokensPage } from "./AgentTokensPage";
import { WorkspaceHeader } from "./WorkspaceHeader";

const SECRET = "mcrm_at_Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTIz";
const view: AgentTokenView = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "claude",
  scopes: ["read", "write"],
  prefix: SECRET.slice(0, 12),
  createdAt: "2026-12-09T08:00:00.000Z",
  expiresAt: "2027-03-09T08:00:00.000Z",
  revokedAt: null,
};
const ok = <T,>(value: T): AgentTokensResult<T> => ({ kind: "ok", value });
const unavailable: AgentTokensResult<never> = { kind: "error", message: "mycrm is unavailable right now. Please try again shortly." };

function fake(over: Partial<AgentTokensApi> = {}): AgentTokensApi {
  return {
    list: vi.fn(async () => ok([])),
    create: vi.fn(async (): Promise<AgentTokensResult<CreatedAgentToken>> => ok({ ...view, secret: SECRET })),
    revoke: vi.fn(async () => ok(null)),
    ...over,
  };
}

const meAs = (role: WorkspaceRole): MeResponse => ({
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role,
});

afterEach(cleanup);

describe("AgentTokensPage", () => {
  it("AGT-09 create shows the secret once and revoke marks the row", async () => {
    const api = fake();
    render(<AgentTokensPage tokens={api} />);
    fireEvent.change(await screen.findByLabelText(/name/i), { target: { value: "claude" } });
    fireEvent.click(screen.getByLabelText(/^read\b/i));
    fireEvent.click(screen.getByLabelText(/^write\b/i));
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));

    expect(await screen.findByText(SECRET, { exact: false })).toBeTruthy();
    expect(api.create).toHaveBeenCalledTimes(1);
    const sent = vi.mocked(api.create).mock.calls[0]?.[0];
    expect(sent?.name).toBe("claude");
    expect([...(sent?.scopes ?? [])].sort()).toEqual(["read", "write"]);
    expect(sent?.expiresInDays).toBeGreaterThanOrEqual(1);
    expect(sent?.expiresInDays).toBeLessThanOrEqual(365);
    expect(screen.getByText("claude")).toBeTruthy();

    // a reload lists the token without its secret
    cleanup();
    const reloaded = fake({ list: vi.fn(async () => ok([view])) });
    render(<AgentTokensPage tokens={reloaded} />);
    expect(await screen.findByText("claude")).toBeTruthy();
    expect(screen.queryByText(SECRET, { exact: false })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(reloaded.revoke).toHaveBeenCalledWith(view.id));
    expect(await screen.findByText(/revoked/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revoke" })).toBeNull();

    // a failing call shows an error line and does not mark the row
    cleanup();
    const failing = fake({
      list: vi.fn(async () => ok([view])),
      revoke: vi.fn(async () => unavailable),
      create: vi.fn(async () => unavailable),
    });
    render(<AgentTokensPage tokens={failing} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/^revoked$/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Revoke" })).toBeTruthy();

    // the header links to the page for admins and members, not viewers
    cleanup();
    for (const role of ["admin", "member"] as const) {
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      expect(screen.getByRole("link", { name: "Agent tokens" }).getAttribute("href")).toBe("/settings/agent-tokens");
      cleanup();
    }
    render(<WorkspaceHeader me={meAs("viewer")} onSignOut={vi.fn(async () => {})} />);
    expect(screen.queryByRole("link", { name: "Agent tokens" })).toBeNull();
  });
});
