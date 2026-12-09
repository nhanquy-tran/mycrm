import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MeResponse, WorkspaceRole } from "@mycrm/shared";
import { WorkspaceHeader } from "./WorkspaceHeader";

const meAs = (role: WorkspaceRole): MeResponse => ({
  user: { id: "u1", email: "ana@acme.test", displayName: null },
  workspace: { id: "w1", name: "Acme" },
  role,
});

afterEach(cleanup);

describe("WorkspaceHeader", () => {
  it("WSP-93 the header shows the Audit log link to admins only", () => {
    for (const role of ["member", "viewer"] as const) {
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      expect(screen.queryByRole("link", { name: "Audit log" })).toBeNull();
      cleanup();
    }
    render(<WorkspaceHeader me={meAs("admin")} onSignOut={vi.fn(async () => {})} />);
    expect(screen.getByRole("link", { name: "Audit log" }).getAttribute("href")).toBe("/audit");
  });

  it("BRF-14 a viewer sees the Brief link", () => {
    render(<WorkspaceHeader me={meAs("viewer")} onSignOut={vi.fn(async () => {})} />);
    expect(screen.getByRole("link", { name: "Brief" }).getAttribute("href")).toBe("/");
  });

  it("DEC-17 every role sees the Autonomy link", () => {
    for (const role of ["admin", "member", "viewer"] as const) {
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      expect(screen.getByRole("link", { name: "Autonomy" }).getAttribute("href")).toBe("/settings/autonomy");
      cleanup();
    }
  });

  it("ONB-55 route and header link", () => {
    for (const role of ["viewer", "member", "admin"] as const) {
      render(<WorkspaceHeader me={meAs(role)} onSignOut={vi.fn(async () => {})} />);
      expect(screen.getByRole("link", { name: "Connections" }).getAttribute("href")).toBe("/settings/connections");
      cleanup();
    }
  });
});
