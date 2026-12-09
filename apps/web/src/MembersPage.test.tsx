import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InvitationView, MeResponse, WorkspaceRole } from "@mycrm/shared";
import type { ApiClient, InvitationsApi } from "./api";
import { Root } from "./Root";

const meAs = (role: WorkspaceRole): MeResponse => ({
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role,
});

const api = (role: WorkspaceRole): ApiClient => ({
  me: vi.fn(async () => ({ kind: "ok" as const, me: meAs(role) })),
  signOut: vi.fn(async () => true),
  auditEvents: vi.fn(async () => ({ kind: "error" as const })),
});

const existing: InvitationView = {
  id: "i0",
  email: "old@acme.test",
  role: "member",
  createdAt: "2026-12-01T00:00:00.000Z",
  expiresAt: "2026-12-08T00:00:00.000Z",
};

function invitations(over: Partial<InvitationsApi> = {}): InvitationsApi {
  return {
    createInvitation: vi.fn(async (email: string, role: WorkspaceRole) => ({
      kind: "ok" as const,
      value: { id: "i1", email, role, expiresAt: "2026-12-16T00:00:00.000Z", link: "https://crm.test/invite/w1/tok123" },
    })),
    listInvitations: vi.fn(async () => ({ kind: "ok" as const, value: [existing] })),
    revokeInvitation: vi.fn(async () => ({ kind: "ok" as const, value: null })),
    ...over,
  };
}

afterEach(cleanup);

describe("MembersPage", () => {
  it("WSP-47 admin invites from the Members page and sees the link", async () => {
    window.history.replaceState(null, "", "/members");
    const inv = invitations();
    render(<Root api={api("admin")} invitations={inv} navigate={vi.fn()} />);

    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "sam@acme.test" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "viewer" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite" }));

    await waitFor(() => expect(inv.createInvitation).toHaveBeenCalledWith("sam@acme.test", "viewer"));
    const field = (await screen.findByDisplayValue("https://crm.test/invite/w1/tok123")) as HTMLInputElement;
    expect(field.readOnly).toBe(true);
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.getByText("sam@acme.test")).toBeTruthy();
    expect(screen.getByText("old@acme.test")).toBeTruthy();
    expect(screen.getByRole("banner").textContent).toContain("Members");
    expect(window.location.href).not.toContain("tok123");

    cleanup();
    const failing = invitations({ createInvitation: vi.fn(async () => ({ kind: "error" as const, message: "Already invited." })) });
    render(<Root api={api("admin")} invitations={failing} navigate={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "kim@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Invite" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Already invited.");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("kim@acme.test");
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("WSP-47 a member sees no invite form", async () => {
    window.history.replaceState(null, "", "/members");
    const inv = invitations();
    render(<Root api={api("member")} invitations={inv} navigate={vi.fn()} />);

    expect(await screen.findByText("Only admins can manage members.")).toBeTruthy();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByRole("button", { name: "Invite" })).toBeNull();
    expect(screen.queryByText("old@acme.test")).toBeNull();
    expect(screen.queryByRole("link", { name: "Members" })).toBeNull();
    expect(inv.listInvitations).not.toHaveBeenCalled();
  });
});
